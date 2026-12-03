/**
 * GET /api/admin/seeder-content?type=welcome_email|orientation
 *
 * Lists every version of one content type, newest first — the version
 * history that backs the admin editor's "restore a previous version"
 * list. Read-only: never sends an email, never touches orientation
 * completion.
 */

import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/app/lib/supabaseAdmin";
import { requireAdminSession } from "@/app/lib/adminGate";

export async function GET(req: Request) {
  const session = await requireAdminSession();
  if (!session) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }

  const { searchParams } = new URL(req.url);
  const contentType = searchParams.get("type");
  if (contentType !== "welcome_email" && contentType !== "orientation") {
    return NextResponse.json({ error: "Invalid content type." }, { status: 400 });
  }

  const { data, error } = await supabaseAdmin
    .from("seeder_content_versions")
    .select("id, content_type, subject, body, label, is_published, created_at, created_by")
    .eq("content_type", contentType)
    .order("created_at", { ascending: false });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ versions: data });
}
