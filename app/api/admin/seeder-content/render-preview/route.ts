/**
 * POST /api/admin/seeder-content/render-preview
 *
 * Renders in-progress draft text through the exact same functions used
 * to send the real email / show the real orientation page, without
 * touching the database at all. Never saves anything, never sends an
 * email, never touches orientation completion — pure render.
 *
 * Body: { contentType, subject?, body, handle, name }
 */

import { NextResponse } from "next/server";
import { requireAdminSession } from "@/app/lib/adminGate";
import { renderWelcomeEmailBody } from "@/app/lib/seederContent";
import { getEmailHeader } from "@/app/lib/emails/components/emailHeader";

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.canarycommons.org";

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

  const { contentType, subject, body: content, handle, name } = body;
  const previewHandle = typeof handle === "string" && handle ? handle : "example-handle";
  const previewName = typeof name === "string" && name ? name : "Example Seeder";

  if (contentType === "welcome_email") {
    const dashboardUrl = `${SITE_URL}/${previewHandle}`;
    const joinUrl = `${SITE_URL}/${previewHandle}/join`;
    const renderedSubject = (typeof subject === "string" ? subject : "").split("{{name}}").join(previewName);
    const { html: bodyHtml } = renderWelcomeEmailBody(typeof content === "string" ? content : "", {
      name: previewName,
      dashboardUrl,
      joinUrl,
    });

    const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8" /><title>${renderedSubject}</title></head>
<body style="margin:0; padding:0; background-color:#fafafa; font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Georgia,serif; color:#1a2332;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#fafafa;">
    <tr><td align="center" style="padding:40px 20px;">
      <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px; width:100%;">
        <tr><td style="font-size:16px; line-height:1.7; color:#1a2332;">
          ${getEmailHeader()}
          ${bodyHtml}
          <div style="text-align:center;color:rgba(138,109,42,0.3);font-size:18px;letter-spacing:0.5em;margin:0 0 18px;">&#10047; &nbsp; &#10047; &nbsp; &#10047;</div>
          <p style="margin:0;">&mdash; Ren<br/>Canary Commons</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

    return NextResponse.json({ html, subject: renderedSubject });
  }

  if (contentType === "orientation") {
    const markdown = (typeof content === "string" ? content : "").replace(/\[your-handle\]/g, previewHandle);
    return NextResponse.json({ markdown });
  }

  return NextResponse.json({ error: "Invalid content type." }, { status: 400 });
}
