-- ============================================================
-- Editable seeder welcome email & orientation content.
--
-- Fully independent of the seeder-compensation migration
-- (20261202_seeder_compensation_stage1.sql) — different table,
-- no shared columns, no ordering dependency. Safe to run in either
-- order, or without the other ever being run.
--
-- Run manually in the Supabase SQL Editor.
-- ============================================================

CREATE TABLE IF NOT EXISTS seeder_content_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  content_type TEXT NOT NULL CHECK (content_type IN ('welcome_email', 'orientation')),
  subject TEXT,                         -- welcome_email only; null for orientation
  body TEXT NOT NULL,
  label TEXT,                           -- e.g. "Original" for the seeded baseline version
  is_published BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL,
  created_by TEXT
);

CREATE INDEX IF NOT EXISTS idx_seeder_content_versions_type_created
  ON seeder_content_versions (content_type, created_at DESC);

-- Database-enforced invariant: at most one published version per
-- content type, ever — even if application logic has a bug or a
-- request is retried. This is on top of (not instead of) the atomic
-- publish function below.
CREATE UNIQUE INDEX IF NOT EXISTS seeder_content_versions_one_published_per_type
  ON seeder_content_versions (content_type)
  WHERE is_published = true;

-- Atomic publish: unpublish whatever was published for this content
-- type (if anything) and publish the target row, as one statement.
-- A single top-level function call runs inside one implicit Postgres
-- transaction, so either both updates happen or neither does — there
-- is no window where this crashes between the two steps.
--
-- Validates the target row exists and matches the requested content
-- type *before* touching anything, and raises an exception otherwise
-- — without this check, a bad/mismatched id would still unpublish the
-- current version in the first UPDATE, then the second UPDATE would
-- silently affect zero rows, leaving nothing published at all.
-- RAISE EXCEPTION aborts the whole function with nothing committed.
CREATE OR REPLACE FUNCTION publish_seeder_content(p_version_id UUID, p_content_type TEXT)
RETURNS void AS $$
DECLARE
  v_exists BOOLEAN;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM seeder_content_versions
    WHERE id = p_version_id AND content_type = p_content_type
  ) INTO v_exists;

  IF NOT v_exists THEN
    RAISE EXCEPTION 'Version % not found for content type %', p_version_id, p_content_type;
  END IF;

  UPDATE seeder_content_versions
    SET is_published = false
    WHERE content_type = p_content_type AND is_published = true;

  UPDATE seeder_content_versions
    SET is_published = true
    WHERE id = p_version_id AND content_type = p_content_type;
END;
$$ LANGUAGE plpgsql;

-- Restrict execution to service_role only — this is a privileged
-- write operation and must not be callable via the REST API by anon
-- or authenticated, regardless of RLS on the underlying table.
REVOKE EXECUTE ON FUNCTION publish_seeder_content(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION publish_seeder_content(UUID, TEXT) TO service_role;

-- ── Row Level Security + explicit grants, same posture as every
-- other table in this project: RLS denies anon/authenticated by
-- default (no policies defined), and the REVOKE below is
-- defense-in-depth at the permission layer too. service_role is
-- unaffected — Supabase configures it to bypass RLS, and it is never
-- revoked here. ──

ALTER TABLE seeder_content_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON seeder_content_versions FROM anon, authenticated;
