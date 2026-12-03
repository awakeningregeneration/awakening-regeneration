import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { readFileSync } from "fs";
import { join } from "path";
import { supabaseAdmin } from "@/app/lib/supabaseAdmin";
import { getSeederSessionFromCookieValue } from "@/app/lib/seederAuth";
import { seederWelcomeEmail } from "@/app/lib/emails/seederWelcome";
import { getPublishedContent } from "@/app/lib/seederContent";
import StartPageClient from "../../start/StartPageClient";
import ContentEditorLink from "./ContentEditorLink";

/**
 * Admin-only preview of the seeder welcome email and orientation
 * content, at /[handle]/admin/preview. Same three-gate auth as
 * /[handle]/admin — read-only: this never sends an email or marks
 * any orientation complete, it just renders the exact same content a
 * real seeder would see, using the same functions/components they use
 * (seederWelcomeEmail, StartPageClient) rather than duplicating them.
 *
 * Optional ?seeder=<handle> shows it personalized for a real seeder
 * instead of a placeholder name.
 */

const ADMIN_SEEDER_EMAIL = process.env.ADMIN_SEEDER_EMAIL;

export default async function AdminPreviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ handle: string }>;
  searchParams: Promise<{ seeder?: string }>;
}) {
  const { handle } = await params;
  const { seeder: previewHandle } = await searchParams;

  // ── Same three-gate auth as /[handle]/admin ──
  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get("cc_seeder_session")?.value;
  const session = getSeederSessionFromCookieValue(sessionCookie);
  if (!session) redirect(`/${handle}/login?next=${encodeURIComponent(`/${handle}/admin/preview`)}`);
  if (session.handle !== handle) notFound();

  const { data: adminSeeder } = await supabaseAdmin
    .from("seeders")
    .select("email")
    .eq("id", session.seeder_id)
    .single();
  if (!adminSeeder) notFound();
  if (!ADMIN_SEEDER_EMAIL || adminSeeder.email !== ADMIN_SEEDER_EMAIL) notFound();

  // ── Resolve who to personalize the preview for ──
  let name = "Example Seeder";
  let previewForHandle = previewHandle || "example-handle";

  if (previewHandle) {
    const { data: target } = await supabaseAdmin
      .from("seeders")
      .select("name, url_handle")
      .ilike("url_handle", previewHandle)
      .maybeSingle();
    if (target) {
      name = target.name || name;
      previewForHandle = target.url_handle;
    }
  }

  const { html: welcomeHtml } = await seederWelcomeEmail(supabaseAdmin, { name, handle: previewForHandle });

  const fallbackMarkdown = readFileSync(
    join(process.cwd(), "SEEDER_ORIENTATION_DRAFT.md"),
    "utf-8"
  );
  const orientationContent = await getPublishedContent(supabaseAdmin, "orientation", {
    subject: null,
    body: fallbackMarkdown,
  });
  const markdown = orientationContent.body.replace(/\[your-handle\]/g, previewForHandle);

  return (
    <div style={{ padding: "24px 16px", maxWidth: 900, margin: "0 auto" }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
        <h1 style={{ fontSize: "1.3rem", marginBottom: 4 }}>Preview: seeder welcome &amp; orientation</h1>
        <ContentEditorLink handle={handle} />
      </div>
      <p style={{ color: "#666", fontSize: "0.9rem", marginBottom: 24 }}>
        Read-only. Nothing is sent, nothing is marked complete. Add{" "}
        <code>?seeder=&lt;their-handle&gt;</code> to the URL to personalize this with a real
        seeder&apos;s name instead of the placeholder.
      </p>

      <h2 style={{ fontSize: "1.1rem", marginBottom: 8 }}>Welcome email</h2>
      <iframe
        title="Welcome email preview"
        srcDoc={welcomeHtml}
        style={{ width: "100%", height: 760, border: "1px solid #ddd", borderRadius: 8, marginBottom: 40 }}
      />

      <h2 style={{ fontSize: "1.1rem", marginBottom: 8 }}>Orientation (first dashboard visit)</h2>
      <div style={{ border: "1px solid #ddd", borderRadius: 8, overflow: "hidden" }}>
        <StartPageClient
          markdown={markdown}
          handle={previewForHandle}
          seederName={name}
          orientationCompletedAt={null}
          referralCode={null}
        />
      </div>
    </div>
  );
}
