import type { Config } from "@netlify/functions";
import { createClient } from "@supabase/supabase-js";

/**
 * Hourly refresh of illumination_coarse_cache (the precomputed
 * coarsest-zoom-band aggregate — see
 * supabase/migrations/20261209_phase_b_illumination_layer.sql and
 * docs/SUSTAINABLE_GROWTH_ARCHITECTURE.md §4.2(i)).
 *
 * Without this, the coarse cache only reflects whatever state it was
 * in when the migration's one-time `SELECT refresh_illumination_coarse_cache();`
 * ran — it would never pick up new listings, removed listings, or
 * category changes. This function is what keeps it current without
 * ever running that aggregation live on a request path.
 *
 * Hourly is deliberately conservative at today's scale (measured at
 * 72ms for the full-table recompute at a 100,611-row synthetic stress
 * test — see the migration's header comment) and cheap to shorten
 * later if the coarsest view ever needs to feel more "live"; nothing
 * about this schedule is load-bearing for correctness, only for
 * staleness window.
 *
 * Mirrors the pattern from seeder-outreach.mts / email-queue-worker.mts:
 * its own Supabase client, relative imports only.
 *
 * NOT YET DEPLOYED — Phase B as a whole has not been deployed. This
 * file is prepared ahead of that deploy so the schedule is already in
 * place the moment the migration itself is applied to production.
 */

const supabase = createClient(
  process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export default async function handler() {
  const startedAt = new Date();

  const { error } = await supabase.rpc("refresh_illumination_coarse_cache");

  const summary = {
    run_at: startedAt.toISOString(),
    duration_ms: Date.now() - startedAt.getTime(),
    ok: !error,
    error: error?.message ?? null,
  };

  if (error) {
    console.error("[illumination-cache-refresh] refresh failed:", error.message);
  } else {
    console.log("[illumination-cache-refresh] Summary:", JSON.stringify(summary));
  }

  return new Response(JSON.stringify(summary), {
    status: error ? 500 : 200,
    headers: { "Content-Type": "application/json" },
  });
}

export const config: Config = {
  schedule: "@hourly",
};
