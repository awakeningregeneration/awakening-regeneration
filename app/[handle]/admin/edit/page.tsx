import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { getSeederSessionFromCookieValue } from "@/app/lib/seederAuth";
import { requireAdminSession } from "@/app/lib/adminGate";
import ContentEditorClient from "./ContentEditorClient";

/**
 * Admin-only content editor at /[handle]/admin/edit — edit, preview,
 * save-as-draft, publish, and restore for the seeder welcome email
 * and orientation content. Same three-gate auth as /[handle]/admin
 * and /[handle]/admin/preview. No session at all redirects to login
 * (so bookmarking this page just works once logged in); any other
 * gate failure still 404s.
 */
export default async function AdminEditPage({
  params,
}: {
  params: Promise<{ handle: string }>;
}) {
  const { handle } = await params;

  const cookieStore = await cookies();
  const rawSession = getSeederSessionFromCookieValue(cookieStore.get("cc_seeder_session")?.value);
  if (!rawSession) redirect(`/${handle}/login?next=${encodeURIComponent(`/${handle}/admin/edit`)}`);

  const session = await requireAdminSession();
  if (!session || session.handle !== handle) notFound();

  return <ContentEditorClient handle={handle} />;
}
