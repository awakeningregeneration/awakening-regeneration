/**
 * Editable seeder welcome-email and orientation content, backed by
 * `seeder_content_versions`. Falls back to the original hardcoded
 * content if the table is empty or unreachable — editing this content
 * can never leave either piece of content missing.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

export type ContentType = "welcome_email" | "orientation";

export type ContentVersion = {
  id: string;
  contentType: ContentType;
  subject: string | null;
  body: string;
  label: string | null;
  isPublished: boolean;
  createdAt: string;
};

export type ValidationResult = { valid: true } | { valid: false; errors: string[] };

/**
 * Required personalization/functional tokens per content type. A
 * welcome email missing its dashboard or join link is a broken email,
 * not a stylistic choice — this is what "I cannot inadvertently break
 * the welcome email" is enforcing.
 */
export function validateWelcomeEmailContent(subject: string, body: string): ValidationResult {
  const errors: string[] = [];
  if (!subject.trim()) errors.push("Subject cannot be empty.");
  if (!body.trim()) errors.push("Body cannot be empty.");
  if (!body.includes("{{name}}")) {
    errors.push("Body must include {{name}} so the email is personalized.");
  }
  if (!body.includes("{{dashboard_url}}") && !body.includes("[DASHBOARD_BUTTON]")) {
    errors.push("Body must include {{dashboard_url}} or [DASHBOARD_BUTTON] — otherwise the seeder has no way to reach her dashboard.");
  }
  if (!body.includes("{{join_url}}") && !body.includes("[JOIN_LINK]")) {
    errors.push("Body must include {{join_url}} or [JOIN_LINK] — otherwise the seeder has no way to share her invitation link.");
  }
  return errors.length > 0 ? { valid: false, errors } : { valid: true };
}

export function validateOrientationContent(body: string): ValidationResult {
  const errors: string[] = [];
  if (!body.trim()) errors.push("Body cannot be empty.");
  if (!body.includes("[your-handle]")) {
    errors.push("Body must include [your-handle] at least once — this is what turns into the seeder's real invitation link.");
  }
  return errors.length > 0 ? { valid: false, errors } : { valid: true };
}

/** The exact button/link HTML already used in the current welcome email, unchanged. */
export function dashboardButtonHtml(dashboardUrl: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 20px;">
  <tr>
    <td align="center" style="border-radius:999px; background-color:#FFD86B;">
      <a href="${dashboardUrl}" target="_blank" style="display:inline-block; padding:14px 28px; color:#1a2a0e; font-weight:700; font-size:16px; text-decoration:none; border-radius:999px;">
        Open your dashboard
      </a>
    </td>
  </tr>
</table>`;
}

export function joinLinkHtml(joinUrl: string): string {
  return `<a href="${joinUrl}" target="_blank" style="font-family:monospace; font-size:14px; color:#8a6d2a; text-decoration:none; border-bottom:1px solid rgba(138,109,42,0.3);">${joinUrl}</a>`;
}

function substitute(body: string, vars: { name: string; dashboardUrl: string; joinUrl: string }): string {
  return body
    .split("{{name}}").join(vars.name)
    .split("{{dashboard_url}}").join(vars.dashboardUrl)
    .split("{{join_url}}").join(vars.joinUrl);
}

/**
 * Renders the editable body into plain-text and HTML forms. Paragraphs
 * are separated by blank lines; [DASHBOARD_BUTTON]/[JOIN_LINK] become
 * the existing styled button/link in HTML, and the plain URL in text.
 */
export function renderWelcomeEmailBody(
  body: string,
  vars: { name: string; dashboardUrl: string; joinUrl: string }
): { text: string; html: string } {
  const substituted = substitute(body, vars);
  const paragraphs = substituted.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);

  const textParagraphs = paragraphs.map((p) =>
    p.replace("[DASHBOARD_BUTTON]", vars.dashboardUrl).replace("[JOIN_LINK]", vars.joinUrl)
  );

  const htmlParagraphs = paragraphs.map((p) => {
    if (p === "[DASHBOARD_BUTTON]") return dashboardButtonHtml(vars.dashboardUrl);
    if (p === "[JOIN_LINK]") return `<p style="margin:0 0 24px;">${joinLinkHtml(vars.joinUrl)}</p>`;
    const withInlineMarkers = p
      .replace("[DASHBOARD_BUTTON]", dashboardButtonHtml(vars.dashboardUrl))
      .replace("[JOIN_LINK]", joinLinkHtml(vars.joinUrl));
    return `<p style="margin:0 0 18px;">${withInlineMarkers.replace(/\n/g, "<br/>")}</p>`;
  });

  return { text: textParagraphs.join("\n\n"), html: htmlParagraphs.join("\n\n") };
}

export type FallbackContent = { subject: string | null; body: string };

/**
 * The content actually used by the welcome email / orientation page:
 * the latest published row if one exists, otherwise the hardcoded
 * original. Never throws — a missing table, a connection hiccup, or an
 * empty table all degrade to the fallback rather than breaking either
 * flow. `isFallback` lets callers (the preview page) show that fact.
 */
export async function getPublishedContent(
  supabase: SupabaseClient,
  contentType: ContentType,
  fallback: FallbackContent
): Promise<{ subject: string | null; body: string; isFallback: boolean; version: ContentVersion | null }> {
  try {
    const { data, error } = await supabase
      .from("seeder_content_versions")
      .select("id, content_type, subject, body, label, is_published, created_at")
      .eq("content_type", contentType)
      .eq("is_published", true)
      .maybeSingle();

    if (error || !data) {
      return { subject: fallback.subject, body: fallback.body, isFallback: true, version: null };
    }

    return {
      subject: data.subject,
      body: data.body,
      isFallback: false,
      version: {
        id: data.id,
        contentType: data.content_type,
        subject: data.subject,
        body: data.body,
        label: data.label,
        isPublished: data.is_published,
        createdAt: data.created_at,
      },
    };
  } catch {
    return { subject: fallback.subject, body: fallback.body, isFallback: true, version: null };
  }
}
