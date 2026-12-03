"use client";

import { useEffect, useState } from "react";

type FlagHistoryEntry = {
  id: number;
  reason: string;
  details: string | null;
  created_at: string;
  reviewed_at: string | null;
  reviewed_by: string | null;
};

type ReviewItem = {
  id: string;
  title?: string | null;
  name?: string | null;
  status: string;
  flag_count: number;
  outstanding_count: number;
  reason_counts: Record<string, number>;
  history: FlagHistoryEntry[];
};

type ReviewData = { listings: ReviewItem[]; stories: ReviewItem[] };

const cardStyle: React.CSSProperties = {
  border: "1px solid rgba(100,150,220,0.2)",
  borderRadius: 12,
  padding: "14px 16px",
  background: "rgba(255,255,255,0.6)",
  marginBottom: 12,
};

const pillStyle: React.CSSProperties = {
  borderRadius: 999,
  border: "1px solid rgba(100,150,220,0.2)",
  padding: "3px 10px",
  fontSize: "0.78rem",
  color: "#3a5a7a",
  background: "rgba(255,255,255,0.5)",
};

const buttonStyle: React.CSSProperties = {
  border: "1px solid rgba(100,150,220,0.25)",
  borderRadius: 8,
  padding: "6px 14px",
  fontSize: "0.82rem",
  cursor: "pointer",
  background: "rgba(255,255,255,0.7)",
  color: "#0d2a4a",
};

function threshold(itemType: "listing" | "story") {
  return itemType === "listing" ? 5 : 3;
}

function ItemCard({
  item,
  itemType,
  onResolve,
}: {
  item: ReviewItem;
  itemType: "listing" | "story";
  onResolve: (itemId: string, outcome: "restore" | "dismiss" | "retain_hidden") => void;
}) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const [confirming, setConfirming] = useState<"restore" | "dismiss" | "retain_hidden" | null>(null);
  const hidden = item.status === "hidden";
  const name = item.title ?? item.name ?? `(untitled, id: ${item.id})`;

  return (
    <div style={cardStyle}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
        <div>
          <div style={{ fontWeight: 600, color: "#0d2a4a", fontSize: "0.95rem" }}>{name}</div>
          <div style={{ marginTop: 4, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <span
              style={{
                ...pillStyle,
                background: hidden ? "rgba(220,90,90,0.15)" : "rgba(255,216,107,0.2)",
                color: hidden ? "#9a2e2e" : "#8a6d2a",
                fontWeight: 700,
              }}
            >
              {hidden ? "Hidden" : "Active, flagged"}
            </span>
            <span style={pillStyle}>
              {item.outstanding_count} of {threshold(itemType)} outstanding flags
            </span>
            {Object.entries(item.reason_counts).map(([reason, count]) => (
              <span key={reason} style={pillStyle}>
                {reason} ({count})
              </span>
            ))}
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {hidden ? (
            <>
              <button type="button" style={buttonStyle} onClick={() => setConfirming("restore")}>
                Restore
              </button>
              <button type="button" style={buttonStyle} onClick={() => setConfirming("retain_hidden")}>
                Retain hidden
              </button>
            </>
          ) : (
            <button type="button" style={buttonStyle} onClick={() => setConfirming("dismiss")}>
              Dismiss flags
            </button>
          )}
        </div>
      </div>

      {confirming && (
        <div style={{ marginTop: 10, padding: "8px 12px", borderRadius: 8, background: "rgba(255,216,107,0.12)", fontSize: "0.85rem" }}>
          {confirming === "restore" &&
            `Restore "${name}" to active, and clear its ${item.outstanding_count} outstanding flag(s) as reviewed?`}
          {confirming === "retain_hidden" &&
            `Keep "${name}" hidden, and clear its ${item.outstanding_count} outstanding flag(s) as reviewed (won't be re-raised unless new flags arrive)?`}
          {confirming === "dismiss" &&
            `Clear "${name}"'s ${item.outstanding_count} outstanding flag(s) as reviewed, without hiding it?`}
          <div style={{ marginTop: 8, display: "flex", gap: 8 }}>
            <button
              type="button"
              style={{ ...buttonStyle, background: "#FFD86B", borderColor: "#FFD86B", fontWeight: 600 }}
              onClick={() => {
                onResolve(item.id, confirming);
                setConfirming(null);
              }}
            >
              Confirm
            </button>
            <button type="button" style={buttonStyle} onClick={() => setConfirming(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => setHistoryOpen((v) => !v)}
        style={{ ...buttonStyle, marginTop: 10, fontSize: "0.78rem", padding: "4px 10px" }}
      >
        {historyOpen ? "Hide" : "Show"} moderation history ({item.history.length})
      </button>
      {historyOpen && (
        <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 6 }}>
          {item.history.map((h) => (
            <div key={h.id} style={{ fontSize: "0.8rem", color: "#4a5d73", borderLeft: "2px solid rgba(100,150,220,0.2)", paddingLeft: 8 }}>
              <div>
                <strong>{h.reason}</strong> — {new Date(h.created_at).toLocaleString()}
                {h.reviewed_at ? ` · reviewed ${new Date(h.reviewed_at).toLocaleString()}${h.reviewed_by ? ` by ${h.reviewed_by}` : ""}` : " · outstanding"}
              </div>
              {h.details && <div style={{ whiteSpace: "pre-wrap" }}>{h.details}</div>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function CommunityReviewAdmin() {
  const [data, setData] = useState<ReviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setErr(null);
    try {
      const res = await fetch("/api/admin/community-review");
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || "Failed to load.");
      setData(json);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to load.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function resolve(
    itemType: "listing" | "story",
    itemId: string,
    outcome: "restore" | "dismiss" | "retain_hidden"
  ) {
    try {
      const res = await fetch("/api/admin/community-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itemType, itemId, outcome }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || "Failed to update.");
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to update.");
    }
  }

  if (loading) return <div style={{ color: "#4a5d73", fontSize: "0.9rem" }}>Loading…</div>;
  if (err) return <div style={{ color: "#9a2e2e", fontSize: "0.9rem" }}>{err}</div>;
  if (!data) return null;

  const hiddenCount =
    data.listings.filter((l) => l.status === "hidden").length +
    data.stories.filter((s) => s.status === "hidden").length;

  return (
    <div>
      {hiddenCount > 0 && (
        <div
          style={{
            marginBottom: 16,
            padding: "10px 14px",
            borderRadius: 10,
            background: "rgba(220,90,90,0.1)",
            color: "#9a2e2e",
            fontSize: "0.88rem",
            fontWeight: 600,
          }}
        >
          {hiddenCount} item(s) currently hidden by community flags — review below.
        </div>
      )}

      <h3 style={{ fontSize: "1rem", color: "#0d2a4a", marginBottom: 10 }}>Listings ({data.listings.length})</h3>
      {data.listings.length === 0 && <div style={{ color: "#4a5d73", fontSize: "0.85rem", marginBottom: 16 }}>No flagged listings.</div>}
      {data.listings.map((item) => (
        <ItemCard key={item.id} item={item} itemType="listing" onResolve={(id, outcome) => resolve("listing", id, outcome)} />
      ))}

      <h3 style={{ fontSize: "1rem", color: "#0d2a4a", marginTop: 24, marginBottom: 10 }}>Stories ({data.stories.length})</h3>
      {data.stories.length === 0 && <div style={{ color: "#4a5d73", fontSize: "0.85rem" }}>No flagged stories.</div>}
      {data.stories.map((item) => (
        <ItemCard key={item.id} item={item} itemType="story" onResolve={(id, outcome) => resolve("story", id, outcome)} />
      ))}
    </div>
  );
}
