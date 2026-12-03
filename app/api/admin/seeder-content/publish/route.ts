/**
 * POST /api/admin/seeder-content/publish
 *
 * Publishes an existing version via the publish_seeder_content RPC —
 * the atomic, database-enforced swap (unpublish current, publish
 * target, or neither if the target doesn't exist/doesn't match the
 * content type). This is also how "restore a previous version" works:
 * it's the exact same call with an older version's id. Never sends an
 * email or touches orientation completion — this only changes which
 * row is_published is true for.
 *
 * Body: { versionId: string, contentType: 'welcome_email' | 'orientation' }
 */

import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/app/lib/supabaseAdmin";
import { requireAdminSession } from "@/app/lib/adminGate";

export async function POST(req: Request) {
  const session = await requireAdminSession();
  if (!session) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const { versionId, contentType } = body;
  if (contentType !== "welcome_email" && contentType !== "orientation") {
    return NextResponse.json({ error: "Invalid content type." }, { status: 400 });
  }
  if (typeof versionId !== "string" || !versionId) {
    return NextResponse.json({ error: "versionId is required." }, { status: 400 });
  }

  const { error } = await supabaseAdmin.rpc("publish_seeder_content", {
    p_version_id: versionId,
    p_content_type: contentType,
  });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json({ success: true });
}
