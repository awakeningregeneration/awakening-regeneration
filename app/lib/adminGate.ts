import { cookies } from "next/headers";
import { supabaseAdmin } from "@/app/lib/supabaseAdmin";
import { getSeederSessionFromCookieValue } from "@/app/lib/seederAuth";

const ADMIN_SEEDER_EMAIL = process.env.ADMIN_SEEDER_EMAIL;

/**
 * The same three-gate auth already used by /[handle]/admin and
 * /[handle]/admin/preview (session cookie -> seeder lookup -> admin
 * email match), factored out for the admin API routes so each one
 * doesn't repeat it. Returns the session on success, or null on any
 * failure — callers should respond 404 on null, matching the existing
 * admin-endpoint-privacy convention (never reveal which gate failed).
 */
export async function requireAdminSession(): Promise<{ seeder_id: string; handle: string } | null> {
  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get("cc_seeder_session")?.value;
  const session = getSeederSessionFromCookieValue(sessionCookie);
  if (!session) return null;

  const { data: seeder } = await supabaseAdmin
    .from("seeders")
    .select("email")
    .eq("id", session.seeder_id)
    .single();
  if (!seeder) return null;
  if (!ADMIN_SEEDER_EMAIL || seeder.email !== ADMIN_SEEDER_EMAIL) return null;

  return session;
}
