import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/app/lib/supabaseAdmin";

// Read-only, non-blocking lookup: which active listings already use this
// steward email? Used by the bulk seeder review to surface a warning (not
// a block) when a contact email is already associated elsewhere — so a
// seeder can confirm a shared contact is intentional rather than it
// silently queuing duplicate outreach to the same inbox.
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const email = searchParams.get("email")?.trim() ?? "";

  if (email.length < 3 || !email.includes("@")) {
    return NextResponse.json({ matches: [] });
  }

  const { data } = await supabaseAdmin
    .from("listings")
    .select("id, title, city")
    .ilike("steward_email", email)
    .eq("status", "active")
    .limit(10);

  return NextResponse.json({ matches: data ?? [] });
}
