"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import StartPageClient from "../../start/StartPageClient";

type ContentType = "welcome_email" | "orientation";

type VersionRow = {
  id: string;
  content_type: ContentType;
  subject: string | null;
  body: string;
  label: string | null;
  is_published: boolean;
  created_at: string;
  created_by: string | null;
};

const PREVIEW_HANDLE = "example-handle";
const PREVIEW_NAME = "Example Seeder";

export default function ContentEditorClient({ handle }: { handle: string }) {
  const [activeType, setActiveType] = useState<ContentType>("welcome_email");
  const [subject, setSubject] = useState("");
  const [bodyText, setBodyText] = useState("");
  const [baseline, setBaseline] = useState({ subject: "", body: "" });
  const [versions, setVersions] = useState<VersionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [previewMarkdown, setPreviewMarkdown] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const isDirty = subject !== baseline.subject || bodyText !== baseline.body;

  async function loadVersions(type: ContentType) {
    setLoading(true);
    setErrorMessage(null);
    try {
      const res = await fetch(`/api/admin/seeder-content?type=${type}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Failed to load content.");
      const loaded: VersionRow[] = data.versions || [];
      setVersions(loaded);
      const published = loaded.find((v) => v.is_published);
      const start = published || loaded[0];
      setSubject(start?.subject || "");
      setBodyText(start?.body || "");
      setBaseline({ subject: start?.subject || "", body: start?.body || "" });
      setPreviewHtml(null);
      setPreviewMarkdown(null);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to load content.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadVersions(activeType);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeType]);

  // ── Protect against losing unsaved edits ──
  useEffect(() => {
    function handleBeforeUnload(e: BeforeUnloadEvent) {
      if (isDirty) {
        e.preventDefault();
        e.returnValue = "";
      }
    }
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isDirty]);

  function switchType(type: ContentType) {
    if (type === activeType) return;
    if (isDirty && !window.confirm("You have unsaved changes that will be lost. Switch anyway?")) {
      return;
    }
    setStatusMessage(null);
    setErrorMessage(null);
    setActiveType(type);
  }

  async function handlePreview() {
    setErrorMessage(null);
    setBusy(true);
    try {
      const res = await fetch("/api/admin/seeder-content/render-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contentType: activeType,
          subject,
          body: bodyText,
          handle: PREVIEW_HANDLE,
          name: PREVIEW_NAME,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Failed to render preview.");
      if (activeType === "welcome_email") {
        setPreviewHtml(data.html);
        setPreviewMarkdown(null);
      } else {
        setPreviewMarkdown(data.markdown);
        setPreviewHtml(null);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to render preview.");
    } finally {
      setBusy(false);
    }
  }

  async function saveDraft(label?: string): Promise<string | null> {
    const res = await fetch("/api/admin/seeder-content/draft", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contentType: activeType, subject, body: bodyText, label }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error || "Failed to save draft.");
    return data.id as string;
  }

  async function handleSaveDraft() {
    setErrorMessage(null);
    setStatusMessage(null);
    setBusy(true);
    try {
      await saveDraft();
      setBaseline({ subject, body: bodyText });
      setStatusMessage("Draft saved. Not published — the live version is unchanged.");
      await loadVersionsOnly();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to save draft.");
    } finally {
      setBusy(false);
    }
  }

  async function loadVersionsOnly() {
    const res = await fetch(`/api/admin/seeder-content?type=${activeType}`);
    const data = await res.json();
    if (res.ok) setVersions(data.versions || []);
  }

  async function handlePublish() {
    setErrorMessage(null);
    setStatusMessage(null);
    setBusy(true);
    try {
      const id = await saveDraft();
      const pubRes = await fetch("/api/admin/seeder-content/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ versionId: id, contentType: activeType }),
      });
      const pubData = await pubRes.json();
      if (!pubRes.ok) throw new Error(pubData?.error || "Failed to publish.");
      setBaseline({ subject, body: bodyText });
      setStatusMessage("Published. This is now live.");
      await loadVersionsOnly();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to publish.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRestore(version: VersionRow) {
    if (isDirty && !window.confirm("You have unsaved changes that will be lost. Restore anyway?")) {
      return;
    }
    setErrorMessage(null);
    setStatusMessage(null);
    setBusy(true);
    try {
      const res = await fetch("/api/admin/seeder-content/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ versionId: version.id, contentType: activeType }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Failed to restore.");
      setSubject(version.subject || "");
      setBodyText(version.body);
      setBaseline({ subject: version.subject || "", body: version.body });
      setStatusMessage(`Restored "${version.label || "this version"}" — now live.`);
      await loadVersionsOnly();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to restore.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ padding: "24px 16px", maxWidth: 900, margin: "0 auto" }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", flexWrap: "wrap", gap: 12, marginBottom: 4 }}>
        <h1 style={{ fontSize: "1.3rem", margin: 0 }}>Edit seeder welcome &amp; orientation</h1>
        <Link href={`/${handle}/admin/preview`} style={{ fontSize: "0.85rem", color: "#8a6d2a" }}>
          &larr; Back to preview
        </Link>
      </div>
      <p style={{ color: "#666", fontSize: "0.9rem", marginBottom: 20 }}>
        Plain text and Markdown only. Previewing or saving a draft never sends an email or affects
        anyone&apos;s orientation status — only Publish or Restore changes what&apos;s live.
      </p>

      <div style={{ display: "flex", gap: 8, marginBottom: 20, borderBottom: "1px solid #ddd" }}>
        {(["welcome_email", "orientation"] as const).map((type) => (
          <button
            key={type}
            onClick={() => switchType(type)}
            style={{
              padding: "8px 16px",
              border: "none",
              borderBottom: activeType === type ? "2px solid #8a6d2a" : "2px solid transparent",
              background: "none",
              fontWeight: activeType === type ? 700 : 400,
              cursor: "pointer",
            }}
          >
            {type === "welcome_email" ? "Welcome email" : "Orientation"}
          </button>
        ))}
      </div>

      {loading ? (
        <p>Loading...</p>
      ) : (
        <>
          {activeType === "welcome_email" && (
            <>
              <label style={{ display: "block", fontSize: "0.85rem", fontWeight: 600, marginBottom: 4 }}>
                Subject
              </label>
              <input
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                style={{ width: "100%", padding: 10, marginBottom: 16, border: "1px solid #ccc", borderRadius: 6, fontSize: "0.95rem" }}
              />
            </>
          )}

          <label style={{ display: "block", fontSize: "0.85rem", fontWeight: 600, marginBottom: 4 }}>
            Body
          </label>
          <p style={{ fontSize: "0.78rem", color: "#777", marginBottom: 6 }}>
            {activeType === "welcome_email"
              ? "Required: {{name}}, and either {{dashboard_url}}/[DASHBOARD_BUTTON] and {{join_url}}/[JOIN_LINK]."
              : "Required: [your-handle] at least once, so the invitation link still works."}
          </p>
          <textarea
            value={bodyText}
            onChange={(e) => setBodyText(e.target.value)}
            rows={activeType === "welcome_email" ? 16 : 28}
            style={{ width: "100%", padding: 10, marginBottom: 12, border: "1px solid #ccc", borderRadius: 6, fontFamily: "monospace", fontSize: "0.85rem" }}
          />

          {isDirty && <p style={{ color: "#a66a00", fontSize: "0.85rem", marginBottom: 12 }}>Unsaved changes.</p>}
          {errorMessage && <p style={{ color: "#b00020", fontSize: "0.85rem", marginBottom: 12 }}>{errorMessage}</p>}
          {statusMessage && <p style={{ color: "#2a6a3a", fontSize: "0.85rem", marginBottom: 12 }}>{statusMessage}</p>}

          <div style={{ display: "flex", gap: 10, marginBottom: 32, flexWrap: "wrap" }}>
            <button onClick={handlePreview} disabled={busy} style={buttonStyle("secondary")}>
              Preview draft
            </button>
            <button onClick={handleSaveDraft} disabled={busy} style={buttonStyle("secondary")}>
              Save draft
            </button>
            <button onClick={handlePublish} disabled={busy} style={buttonStyle("primary")}>
              Publish
            </button>
          </div>

          {previewHtml && (
            <>
              <h2 style={{ fontSize: "1.05rem", marginBottom: 8 }}>Draft preview</h2>
              <iframe
                title="Draft welcome email preview"
                srcDoc={previewHtml}
                style={{ width: "100%", height: 600, border: "1px solid #ddd", borderRadius: 8, marginBottom: 32 }}
              />
            </>
          )}
          {previewMarkdown && (
            <>
              <h2 style={{ fontSize: "1.05rem", marginBottom: 8 }}>Draft preview</h2>
              <div style={{ border: "1px solid #ddd", borderRadius: 8, overflow: "hidden", marginBottom: 32 }}>
                <StartPageClient
                  markdown={previewMarkdown}
                  handle={PREVIEW_HANDLE}
                  seederName={PREVIEW_NAME}
                  orientationCompletedAt={null}
                  referralCode={null}
                />
              </div>
            </>
          )}

          <h2 style={{ fontSize: "1.05rem", marginBottom: 8 }}>Version history</h2>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {versions.map((v) => (
              <div
                key={v.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "10px 14px",
                  border: "1px solid #e0e0e0",
                  borderRadius: 8,
                  background: v.is_published ? "rgba(255,216,107,0.12)" : "transparent",
                }}
              >
                <div style={{ fontSize: "0.85rem" }}>
                  {v.label && <strong>{v.label}</strong>}{v.label ? " — " : ""}
                  {new Date(v.created_at).toLocaleString()}
                  {v.is_published && <span style={{ marginLeft: 8, color: "#8a6d2a", fontWeight: 600 }}>Published</span>}
                </div>
                {!v.is_published && (
                  <button onClick={() => handleRestore(v)} disabled={busy} style={buttonStyle("secondary")}>
                    Restore
                  </button>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function buttonStyle(kind: "primary" | "secondary"): React.CSSProperties {
  return {
    padding: "10px 18px",
    borderRadius: 999,
    border: kind === "primary" ? "none" : "1px solid #8a6d2a",
    background: kind === "primary" ? "#FFD86B" : "transparent",
    color: kind === "primary" ? "#1a2a0e" : "#8a6d2a",
    fontWeight: 700,
    fontSize: "0.85rem",
    cursor: "pointer",
  };
}
