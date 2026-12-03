/**
 * Seeder welcome email — sent manually by Ren when onboarding a new seeder.
 *
 * Content is editable from /[handle]/admin/preview (the published row in
 * `seeder_content_versions`), falling back to the original hardcoded
 * content below if nothing has been published yet — this file's
 * DEFAULT_SUBJECT/DEFAULT_BODY are that fallback, not the live content.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { getEmailHeader } from "./components/emailHeader";
import { getPublishedContent, renderWelcomeEmailBody } from "@/app/lib/seederContent";

const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.canarycommons.org";

const DEFAULT_SUBJECT = "Welcome, {{name}}. Here's your seeder space.";
const DEFAULT_BODY = `Hi {{name}},

I'm so glad you're stepping into this. Canary Commons grows through people who care, and the work you're about to do — placing lights for businesses and organizations you know and find — is what makes the map real.

Two links you'll want to keep:

Your dashboard — this is your working space. Place new lights, track outreach, see the lights you've placed.
[DASHBOARD_BUTTON]

Your direct invitation link — share this with anyone who wants to support Canary Commons as a Founder. They'll arrive through you.
[JOIN_LINK]

When you visit your dashboard for the first time, you'll go through a short orientation — three things to know before placing your first light. Take your time with it. There's no hurry.

If anything is unclear or feels off, just write me back. This is small enough that we're all still in the room together.`;

export async function seederWelcomeEmail(
  supabase: SupabaseClient,
  options: { name: string; handle: string }
): Promise<{ subject: string; html: string; text: string }> {
  const { name, handle } = options;

  const dashboardUrl = `${SITE_URL}/${handle}`;
  const joinUrl = `${SITE_URL}/${handle}/join`;

  const content = await getPublishedContent(supabase, "welcome_email", {
    subject: DEFAULT_SUBJECT,
    body: DEFAULT_BODY,
  });

  const subject = (content.subject ?? DEFAULT_SUBJECT).split("{{name}}").join(name);
  const { text: bodyText, html: bodyHtml } = renderWelcomeEmailBody(content.body, {
    name,
    dashboardUrl,
    joinUrl,
  });

  const text = `${bodyText}

— Ren
Canary Commons`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${subject}</title>
</head>
<body style="margin:0; padding:0; background-color:#fafafa; font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Georgia,serif; color:#1a2332;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#fafafa;">
    <tr>
      <td align="center" style="padding:40px 20px;">
        <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px; width:100%;">
          <tr>
            <td style="font-size:16px; line-height:1.7; color:#1a2332;">

              ${getEmailHeader()}

              ${bodyHtml}

              <div style="text-align:center;color:rgba(138,109,42,0.3);font-size:18px;letter-spacing:0.5em;margin:0 0 18px;">
                &#10047; &nbsp; &#10047; &nbsp; &#10047;
              </div>

              <p style="margin:0;">
                &mdash; Ren<br/>
                Canary Commons
              </p>

            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return { subject, html, text };
}
