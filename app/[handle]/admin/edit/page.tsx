import { notFound } from "next/navigation";
import { requireAdminSession } from "@/app/lib/adminGate";
import ContentEditorClient from "./ContentEditorClient";

/**
 * Admin-only content editor at /[handle]/admin/edit — edit, preview,
 * save-as-draft, publish, and restore for the seeder welcome email
 * and orientation content. Same three-gate auth as /[handle]/admin
 * and /[handle]/admin/preview.
 */
export default async function AdminEditPage({
  params,
}: {
  params: Promise<{ handle: string }>;
}) {
  const { handle } = await params;
  const session = await requireAdminSession();
  if (!session || session.handle !== handle) notFound();

  return <ContentEditorClient handle={handle} />;
}
