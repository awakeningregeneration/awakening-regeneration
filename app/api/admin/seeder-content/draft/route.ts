/**
 * POST /api/admin/seeder-content/draft
 *
 * Saves a new draft version — always an insert, never an update, so
 * every save is independently restorable later. Never publishes
 * anything (is_published defaults to false) and never sends an email
 * or touches orientation completion. Body is validated with the same
 * rules enforced at publish time, so an invalid draft is caught early
 * rather than only when publishing is attempted.
 *
 * Body: { contentType: 'welcome_email' | 'orientation', subject?: string, body: string, label?: string }
 */

import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/app/lib/supabaseAdmin";
import { requireAdminSession } from "@/app/lib/adminGate";
import { validateWelcomeEmailContent, validateOrientationContent } from "@/app/lib/seederContent";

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

  const { contentType, subject, body: content, label } = body;

  if (contentType !== "welcome_email" && contentType !== "orientation") {
    return NextResponse.json({ error: "Invalid content type." }, { status: 400 });
  }
  if (typeof content !== "string") {
    return NextResponse.json({ error: "Body is required." }, { status: 400 });
  }

  if (contentType === "welcome_email") {
    const check = validateWelcomeEmailContent(subject || "", content);
    if (!check.valid) {
      return NextResponse.json({ error: check.errors.join(" ") }, { status: 400 });
    }
  } else {
    const check = validateOrientationContent(content);
    if (!check.valid) {
      return NextResponse.json({ error: check.errors.join(" ") }, { status: 400 });
    }
  }

  const { data, error } = await supabaseAdmin
    .from("seeder_content_versions")
    .insert({
      content_type: contentType,
      subject: contentType === "welcome_email" ? subject.trim() : null,
      body: content,
      label: typeof label === "string" && label.trim() ? label.trim() : null,
      is_published: false,
      created_by: session.seeder_id,
    })
    .select("id, created_at")
    .single();

  if (error || !data) {
    return NextResponse.json({ error: error?.message || "Failed to save draft." }, { status: 500 });
  }

  return NextResponse.json({ success: true, id: data.id, created_at: data.created_at });
}
