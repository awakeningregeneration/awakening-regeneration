"use client";

import { useState, useRef } from "react";
import Link from "next/link";
import { normalizeState } from "@/app/lib/normalize";
import { buildOutreachMessage } from "@/app/lib/outreachTemplate";

const CATEGORIES = [
  "Food & Nourishment",
  "Home & Shelter",
  "Health & Wellbeing",
  "Energy & Infrastructure",
  "Land & Ecology",
  "Materials & Goods",
  "Learning & Education",
  "Travel & Movement",
  "Community & Culture",
  "Conflict Transformation & Repair",
  "Finance & Systems",
];

const STATES = [
  "Alabama", "Alaska", "Arizona", "Arkansas", "California", "Colorado",
  "Connecticut", "Delaware", "Florida", "Georgia", "Hawaii", "Idaho",
  "Illinois", "Indiana", "Iowa", "Kansas", "Kentucky", "Louisiana",
  "Maine", "Maryland", "Massachusetts", "Michigan", "Minnesota",
  "Mississippi", "Missouri", "Montana", "Nebraska", "Nevada",
  "New Hampshire", "New Jersey", "New Mexico", "New York",
  "North Carolina", "North Dakota", "Ohio", "Oklahoma", "Oregon",
  "Pennsylvania", "Rhode Island", "South Carolina", "South Dakota",
  "Tennessee", "Texas", "Utah", "Vermont", "Virginia", "Washington",
  "West Virginia", "Wisconsin", "Wyoming", "District of Columbia",
];

const PRACTICES = [
  "Organic", "Regenerative", "Permaculture", "Fair Trade",
  "Biodegradable", "Compostable", "Recycled Materials", "Upcycled Materials",
  "Low Waste", "Zero Waste", "Local", "Worker-Owned / Cooperative",
  "Community Owned", "Renewable Energy", "Educational",
  "Accessible / Sliding Scale", "Volunteer Run", "Nonprofit / Mission Driven",
  "Indigenous Led", "Women Led", "Trauma-Informed", "Restorative",
  "Somatic", "Nonviolent", "Peer Supported", "Community Led",
  "Justice-Oriented",
  "Natural Practices", "Non-GMO", "Grass-Fed",
  "Ethically Sourced/Raised", "Free-Range", "Organic Options",
];

type ExtraLocation = {
  id: string;
  address: string;
  city: string;
  state: string;
  venue_name?: string;
  zip?: string;
};

type ListingDraft = {
  id: string;
  business_name: string;
  description: string;
  category: string[];
  practices: string[];
  city: string;
  state: string;
  venue_name?: string;
  address: string;
  zip?: string;
  website: string;
  steward_email: string;
  no_public_email: boolean;
  isMultiLocation: boolean;
  multiLocationType: "independent" | "same_team" | null;
  extraLocations: ExtraLocation[];
  status: "pending" | "placing" | "placed" | "skipped" | "error";
  error?: string;
  listingId?: string;
};

const orbs = [
  { left: "6%", top: "8%", size: 5, opacity: 0.6 },
  { left: "18%", top: "15%", size: 3, opacity: 0.45 },
  { left: "32%", top: "6%", size: 6, opacity: 0.65 },
  { left: "48%", top: "22%", size: 4, opacity: 0.5 },
  { left: "64%", top: "12%", size: 7, opacity: 0.7 },
  { left: "82%", top: "18%", size: 4, opacity: 0.55 },
  { left: "10%", top: "38%", size: 6, opacity: 0.65 },
  { left: "42%", top: "44%", size: 3, opacity: 0.4 },
  { left: "72%", top: "40%", size: 8, opacity: 0.7 },
  { left: "22%", top: "68%", size: 5, opacity: 0.55 },
  { left: "56%", top: "72%", size: 4, opacity: 0.5 },
  { left: "88%", top: "85%", size: 6, opacity: 0.6 },
];

function Atmosphere() {
  return (
    <>
      <div
        style={{
          position: "fixed",
          inset: 0,
          zIndex: 0,
          background:
            "radial-gradient(ellipse at 50% 0%, rgba(180,210,255,0.9) 0%, rgba(120,170,230,0.85) 25%, rgba(70,120,200,0.9) 60%, rgba(30,70,150,1) 100%)",
          pointerEvents: "none",
        }}
      />
      <div
        style={{
          position: "fixed",
          inset: 0,
          zIndex: 0,
          background:
            "radial-gradient(ellipse at 50% 42%, rgba(255,255,255,0.18) 0%, transparent 58%)",
          pointerEvents: "none",
        }}
      />
      {orbs.map((orb, i) => (
        <div
          key={i}
          style={{
            position: "fixed",
            left: orb.left,
            top: orb.top,
            width: orb.size,
            height: orb.size,
            borderRadius: "50%",
            background: "rgba(255,244,200,0.65)",
            opacity: orb.opacity,
            boxShadow:
              "0 0 8px 3px rgba(255,220,140,0.18), 0 0 20px 5px rgba(255,200,100,0.08)",
            pointerEvents: "none",
            zIndex: 0,
          }}
        />
      ))}
    </>
  );
}

let nextId = 0;

export default function BulkPlacePageClient({
  handle,
  seederName,
}: {
  handle: string;
  seederName: string;
}) {
  const [rawJson, setRawJson] = useState("");
  const [parseError, setParseError] = useState("");
  const [drafts, setDrafts] = useState<ListingDraft[]>([]);
  const [stage, setStage] = useState<"input" | "review">("input");
  // confirmPendingId: the draft waiting for the place-confirm dialog
  const [confirmPendingId, setConfirmPendingId] = useState<string | null>(null);

  // ── Per-card duplicate detection ──
  const dupTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const [cardDupMatches, setCardDupMatches] = useState<Record<string, { id: string; title: string; city: string } | null>>({});
  const [cardDupDismissed, setCardDupDismissed] = useState<Record<string, boolean>>({});

  function checkCardDuplicate(draftId: string, name: string, city: string, address: string) {
    if (dupTimers.current[draftId]) clearTimeout(dupTimers.current[draftId]);
    if (cardDupDismissed[draftId] || name.trim().length < 2 || city.trim().length < 2) {
      setCardDupMatches((prev) => ({ ...prev, [draftId]: null }));
      return;
    }
    dupTimers.current[draftId] = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ name: name.trim(), city: city.trim() });
        if (address.trim()) params.set("address", address.trim());
        const res = await fetch(`/api/listings/check-duplicate?${params.toString()}`);
        const data = await res.json();
        setCardDupMatches((prev) => ({ ...prev, [draftId]: data.matched ?? null }));
      } catch {
        // silent fail
      }
    }, 500);
  }

  // ── Per-card steward-email warning (non-blocking) ──
  const emailTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const [cardEmailMatches, setCardEmailMatches] = useState<Record<string, { id: string; title: string; city: string }[]>>({});
  const [cardEmailDismissed, setCardEmailDismissed] = useState<Record<string, boolean>>({});

  function checkCardStewardEmail(draftId: string, email: string) {
    if (emailTimers.current[draftId]) clearTimeout(emailTimers.current[draftId]);
    if (cardEmailDismissed[draftId] || !email.trim().includes("@")) {
      setCardEmailMatches((prev) => ({ ...prev, [draftId]: [] }));
      return;
    }
    emailTimers.current[draftId] = setTimeout(async () => {
      try {
        const res = await fetch(`/api/listings/check-steward-email?email=${encodeURIComponent(email.trim())}`);
        const data = await res.json();
        setCardEmailMatches((prev) => ({ ...prev, [draftId]: Array.isArray(data.matches) ? data.matches : [] }));
      } catch {
        // silent fail
      }
    }, 500);
  }

  const PLACE_CONFIRM_SKIP_KEY = "canary_place_confirm_skip";

  function requestPlacement(id: string) {
    const skip = typeof window !== "undefined"
      && localStorage.getItem(PLACE_CONFIRM_SKIP_KEY) === "true";
    if (skip) {
      placeDraft(id);
    } else {
      setConfirmPendingId(id);
    }
  }

  function handleConfirmContinue(dontShowAgain: boolean) {
    const id = confirmPendingId;
    setConfirmPendingId(null);
    if (dontShowAgain) {
      localStorage.setItem(PLACE_CONFIRM_SKIP_KEY, "true");
    }
    if (id) placeDraft(id);
  }

  function handleConfirmSkip() {
    const id = confirmPendingId;
    setConfirmPendingId(null);
    if (id) skipDraft(id);
  }

  function handleParse() {
    setParseError("");
    try {
      const parsed = JSON.parse(rawJson);
      if (!Array.isArray(parsed)) {
        setParseError("Expected a JSON array. Wrap your listings in [ ... ].");
        return;
      }
      if (parsed.length === 0) {
        setParseError("The array is empty.");
        return;
      }
      if (parsed.length > 50) {
        setParseError("Maximum 50 listings per batch.");
        return;
      }

      const items: ListingDraft[] = parsed.map((raw) => {
        // Resolve a raw category string to a canonical CATEGORIES value.
        // Tries exact match first, then case-insensitive + trimmed fallback.
        // Values that don't match either way are dropped rather than guessed.
        function resolveCategory(c: unknown): string | null {
          if (typeof c !== "string") return null;
          const trimmed = c.trim();
          if (CATEGORIES.includes(trimmed)) return trimmed;
          const lower = trimmed.toLowerCase();
          return CATEGORIES.find((cat) => cat.toLowerCase() === lower) ?? null;
        }

        const rawCats: unknown[] = Array.isArray(raw.category)
          ? raw.category
          : typeof raw.category === "string"
          ? [raw.category]
          : [];
        const cat = rawCats
          .map(resolveCategory)
          .filter((c): c is string => c !== null)
          .slice(0, 5);
        const prac = (Array.isArray(raw.practices)
          ? raw.practices.filter((p: string) => typeof p === "string")
          : []
        ).filter((p: string) => PRACTICES.includes(p));

        // Detect multi-location entries (locations array with > 1 items)
        let primaryCity = String(raw.city || "").trim();
        let primaryState = normalizeState(String(raw.state || ""));
        let primaryAddress = String(raw.address || "").trim();
        let primaryVenueName = raw.venue_name ? String(raw.venue_name).trim() : undefined;
        let primaryZip = raw.zip ? String(raw.zip).trim() : undefined;
        let isMultiLocation = false;
        let multiLocationType: "independent" | "same_team" | null = null;
        let extraLocations: ExtraLocation[] = [];

        if (Array.isArray(raw.locations) && raw.locations.length > 1) {
          isMultiLocation = true;
          multiLocationType = "same_team";
          const [first, ...rest] = raw.locations as Record<string, unknown>[];
          if (first) {
            primaryCity = String(first.city || "").trim() || primaryCity;
            primaryState = normalizeState(String(first.state || "")) || primaryState;
            primaryAddress = String(first.address || "").trim() || primaryAddress;
            primaryVenueName = first.venue_name ? String(first.venue_name).trim() : primaryVenueName;
            primaryZip = first.zip ? String(first.zip).trim() : primaryZip;
          }
          extraLocations = rest.map((loc) => ({
            id: `loc-${nextId++}`,
            address: String(loc.address || "").trim(),
            city: String(loc.city || "").trim(),
            state: normalizeState(String(loc.state || "")),
            venue_name: loc.venue_name ? String(loc.venue_name).trim() : undefined,
            zip: loc.zip ? String(loc.zip).trim() : undefined,
          }));
        }

        return {
          id: `draft-${nextId++}`,
          business_name: String(raw.business_name || raw.title || "").trim(),
          description: String(raw.description || "").trim(),
          category: cat,
          practices: prac,
          city: primaryCity,
          state: primaryState,
          venue_name: primaryVenueName,
          address: primaryAddress,
          zip: primaryZip,
          website: String(raw.website || "").trim(),
          steward_email: String(raw.steward_email || "").trim(),
          no_public_email: raw.no_public_email === true,
          isMultiLocation,
          multiLocationType,
          extraLocations,
          status: "pending" as const,
        };
      });

      setDrafts(items);
      setStage("review");
    } catch {
      setParseError(
        "Could not parse JSON. Check for missing commas, unclosed brackets, or unescaped quotes."
      );
    }
  }

  function updateDraft(id: string, field: keyof ListingDraft, value: unknown) {
    setDrafts((prev) => {
      const updated = prev.map((d) => (d.id === id ? { ...d, [field]: value } : d));
      const draft = updated.find((d) => d.id === id);
      if (draft) {
        if (field === "business_name") {
          setCardDupDismissed((prev) => ({ ...prev, [id]: false }));
          checkCardDuplicate(id, value as string, draft.city, draft.address);
        } else if (field === "city") {
          setCardDupDismissed((prev) => ({ ...prev, [id]: false }));
          checkCardDuplicate(id, draft.business_name, value as string, draft.address);
        } else if (field === "address") {
          setCardDupDismissed((prev) => ({ ...prev, [id]: false }));
          checkCardDuplicate(id, draft.business_name, draft.city, value as string);
        } else if (field === "steward_email") {
          setCardEmailDismissed((prev) => ({ ...prev, [id]: false }));
          checkCardStewardEmail(id, value as string);
        }
      }
      return updated;
    });
  }

  function toggleCategory(id: string, cat: string) {
    setDrafts((prev) =>
      prev.map((d) => {
        if (d.id !== id) return d;
        const has = d.category.includes(cat);
        if (has) return { ...d, category: d.category.filter((c) => c !== cat) };
        if (d.category.length >= 5) return d;
        return { ...d, category: [...d.category, cat] };
      })
    );
  }

  function togglePractice(id: string, prac: string) {
    setDrafts((prev) =>
      prev.map((d) => {
        if (d.id !== id) return d;
        const has = d.practices.includes(prac);
        return {
          ...d,
          practices: has
            ? d.practices.filter((p) => p !== prac)
            : [...d.practices, prac],
        };
      })
    );
  }

  function addExtraLocation(draftId: string) {
    setDrafts((prev) =>
      prev.map((d) =>
        d.id !== draftId
          ? d
          : {
              ...d,
              extraLocations: [
                ...d.extraLocations,
                { id: `loc-${nextId++}`, address: "", city: "", state: "", venue_name: undefined, zip: undefined },
              ],
            }
      )
    );
  }

  function removeExtraLocation(draftId: string, locId: string) {
    setDrafts((prev) =>
      prev.map((d) =>
        d.id !== draftId
          ? d
          : { ...d, extraLocations: d.extraLocations.filter((l) => l.id !== locId) }
      )
    );
  }

  function updateExtraLocation(draftId: string, locId: string, field: keyof ExtraLocation, value: string) {
    setDrafts((prev) =>
      prev.map((d) =>
        d.id !== draftId
          ? d
          : {
              ...d,
              extraLocations: d.extraLocations.map((l) =>
                l.id !== locId ? l : { ...l, [field]: value }
              ),
            }
      )
    );
  }

  function skipDraft(id: string) {
    updateDraft(id, "status", "skipped");
  }

  async function placeDraft(id: string) {
    const draft = drafts.find((d) => d.id === id);
    if (!draft) return;

    updateDraft(id, "status", "placing");
    updateDraft(id, "error", undefined);

    try {
      // Build locations payload for same-team multi-location cards
      const locationsPayload =
        draft.isMultiLocation && draft.multiLocationType === "same_team"
          ? [
              {
                address: draft.address.trim() || undefined,
                city: draft.city.trim(),
                state: draft.state.trim(),
                venue_name: draft.venue_name || undefined,
                zip: draft.zip || undefined,
              },
              ...draft.extraLocations.map((l) => ({
                address: l.address.trim() || undefined,
                city: l.city.trim(),
                state: l.state.trim(),
                venue_name: l.venue_name || undefined,
                zip: l.zip || undefined,
              })),
            ]
          : undefined;

      const res = await fetch("/api/seeder/place-listing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: draft.business_name,
          description: draft.description,
          category: draft.category,
          practices: draft.practices,
          city: draft.city,
          state: draft.state,
          venue_name: draft.venue_name || undefined,
          address: draft.address,
          zip: draft.zip || undefined,
          website: draft.website,
          steward_email: draft.steward_email || undefined,
          no_public_email: draft.no_public_email,
          ...(locationsPayload ? { locations: locationsPayload } : {}),
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        setDrafts((prev) =>
          prev.map((d) =>
            d.id === id
              ? { ...d, status: "error", error: data.error || "Failed to place." }
              : d
          )
        );
        return;
      }

      if (data.requires_override) {
        setDrafts((prev) =>
          prev.map((d) =>
            d.id === id
              ? {
                  ...d,
                  status: "error",
                  error: `Do-not-list match: "${data.matched?.title}" in ${data.matched?.city}. Reason: ${data.matched?.reason || "not specified"}.`,
                }
              : d
          )
        );
        return;
      }

      if (data.duplicate_found) {
        setDrafts((prev) =>
          prev.map((d) =>
            d.id === id
              ? {
                  ...d,
                  status: "error",
                  error: `Possible duplicate: "${data.matched?.title}" in ${data.matched?.city} is already on the map.`,
                }
              : d
          )
        );
        return;
      }

      setDrafts((prev) =>
        prev.map((d) =>
          d.id === id
            ? { ...d, status: "placed", listingId: data.listingId }
            : d
        )
      );
    } catch (err) {
      setDrafts((prev) =>
        prev.map((d) =>
          d.id === id
            ? {
                ...d,
                status: "error",
                error: err instanceof Error ? err.message : "Network error.",
              }
            : d
        )
      );
    }
  }

  const pending = drafts.filter((d) => d.status === "pending" || d.status === "error").length;
  const placed = drafts.filter((d) => d.status === "placed").length;
  const skipped = drafts.filter((d) => d.status === "skipped").length;
  const allDone = drafts.length > 0 && pending === 0 && drafts.every((d) => d.status !== "placing");

  const inputStyle: React.CSSProperties = {
    width: "100%",
    padding: "10px 14px",
    borderRadius: 10,
    border: "1px solid rgba(100,150,220,0.25)",
    background: "rgba(255,255,255,0.9)",
    color: "#0d2a4a",
    fontSize: "0.92rem",
    outline: "none",
  };

  return (
    <main
      style={{
        minHeight: "100vh",
        color: "#0d2a4a",
        position: "relative",
        overflow: "hidden",
        padding: "clamp(44px, 7vw, 72px) 20px 72px",
      }}
    >
      <Atmosphere />

      <div
        style={{
          position: "relative",
          zIndex: 2,
          maxWidth: 820,
          margin: "0 auto",
        }}
      >
        <div
          style={{
            borderRadius: 22,
            border: "1px solid rgba(255,255,255,0.6)",
            background: "rgba(255,255,255,0.82)",
            backdropFilter: "blur(12px)",
            padding: "clamp(24px, 5vw, 40px)",
          }}
        >
          <h1
            style={{
              fontSize: "clamp(1.25rem, 2.5vw, 1.5rem)",
              lineHeight: 1.3,
              fontWeight: 650,
              color: "#8a6d2a",
              margin: "0 0 8px",
              textAlign: "center",
            }}
          >
            Place a small batch of lights
          </h1>
          <p
            style={{
              fontSize: "0.9rem",
              color: "#3a5a7a",
              textAlign: "center",
              lineHeight: 1.5,
              margin: "0 0 28px",
            }}
          >
            Paste structured listing data below. Review each one, edit as
            needed, and place them one at a time.
          </p>

          {stage === "input" && (
            <>
              <textarea
                value={rawJson}
                onChange={(e) => setRawJson(e.target.value)}
                placeholder='Paste a JSON array of listings here...'
                rows={14}
                style={{
                  ...inputStyle,
                  fontFamily: "monospace",
                  fontSize: "0.82rem",
                  resize: "vertical",
                  minHeight: 200,
                }}
              />
              {parseError && (
                <p
                  style={{
                    fontSize: "0.85rem",
                    color: "#9b2222",
                    margin: "10px 0 0",
                  }}
                >
                  {parseError}
                </p>
              )}
              <div style={{ textAlign: "center", marginTop: 16 }}>
                <button
                  type="button"
                  onClick={handleParse}
                  disabled={!rawJson.trim()}
                  style={{
                    padding: "12px 24px",
                    borderRadius: 999,
                    border: "none",
                    background: !rawJson.trim() ? "rgba(255,216,107,0.4)" : "#FFD86B",
                    color: "#1a2a0e",
                    fontWeight: 700,
                    fontSize: "0.95rem",
                    cursor: !rawJson.trim() ? "not-allowed" : "pointer",
                    boxShadow:
                      "0 0 20px rgba(255,216,107,0.25), 0 4px 14px rgba(255,200,80,0.18)",
                  }}
                >
                  Parse &amp; Review
                </button>
              </div>
            </>
          )}

          {stage === "review" && (
            <>
              {/* Counts */}
              <div
                style={{
                  display: "flex",
                  gap: 20,
                  justifyContent: "center",
                  flexWrap: "wrap",
                  marginBottom: 20,
                  fontSize: "0.88rem",
                  color: "#2a3a4a",
                }}
              >
                <span><strong>{pending}</strong> to review</span>
                <span><strong>{placed}</strong> placed</span>
                <span><strong>{skipped}</strong> skipped</span>
              </div>

              {/* Back to input */}
              <div style={{ textAlign: "center", marginBottom: 20 }}>
                <button
                  type="button"
                  onClick={() => setStage("input")}
                  style={{
                    background: "none",
                    border: "none",
                    color: "#6b7c94",
                    fontSize: "0.82rem",
                    cursor: "pointer",
                    textDecoration: "underline",
                    textUnderlineOffset: 2,
                  }}
                >
                  ← Back to paste
                </button>
              </div>

              {/* Cards */}
              <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                {drafts.map((draft) => {
                  if (draft.status === "skipped") return null;

                  const isPlaced = draft.status === "placed";
                  const isPlacing = draft.status === "placing";
                  const isError = draft.status === "error";
                  // At least one practice, and either a real steward email or an
                  // explicit "no public email" selection — both required before
                  // Place is enabled, so a card can't silently skip outreach or
                  // fail validation only after an attempt (see FLIGHT-READINESS.md
                  // known gaps).
                  const hasValidEmailChoice =
                    draft.no_public_email || draft.steward_email.trim().includes("@");
                  const hasPractice = draft.practices.length > 0;

                  const canPlace =
                    draft.isMultiLocation && draft.multiLocationType === "same_team"
                      ? !!(
                          draft.business_name.trim() &&
                          draft.city.trim() &&
                          draft.state.trim() &&
                          draft.category.length > 0 &&
                          hasPractice &&
                          hasValidEmailChoice &&
                          draft.extraLocations.length > 0 &&
                          draft.extraLocations.every((l) => l.city.trim() && l.state.trim())
                        )
                      : !!(
                          draft.business_name.trim() &&
                          draft.city.trim() &&
                          draft.state.trim() &&
                          draft.address.trim() &&
                          draft.category.length > 0 &&
                          hasPractice &&
                          hasValidEmailChoice
                        );

                  return (
                    <div
                      key={draft.id}
                      style={{
                        padding: "18px 20px",
                        borderRadius: 16,
                        border: isPlaced
                          ? "1px solid rgba(120,200,140,0.3)"
                          : isError
                            ? "1px solid rgba(200,120,120,0.3)"
                            : "1px solid rgba(100,150,220,0.15)",
                        background: isPlaced
                          ? "rgba(240,255,245,0.5)"
                          : "rgba(255,255,255,0.5)",
                        opacity: isPlaced ? 0.7 : 1,
                      }}
                    >
                      {/* Status */}
                      <div
                        style={{
                          fontSize: "0.78rem",
                          fontWeight: 600,
                          marginBottom: 10,
                          color: isPlaced
                            ? "#2a6a3a"
                            : isError
                              ? "#9b2222"
                              : isPlacing
                                ? "#8a6d2a"
                                : "#6b7c94",
                        }}
                      >
                        {isPlaced
                          ? `Placed ✓ (ID: ${draft.listingId})`
                          : isPlacing
                            ? "Placing..."
                            : isError
                              ? `Error: ${draft.error}`
                              : "Pending review"}
                      </div>

                      {/* Post-placement outreach letter for no-public-email listings */}
                      {isPlaced && draft.no_public_email && draft.listingId && (
                        <div
                          style={{
                            marginTop: 6,
                            padding: "12px 14px",
                            borderRadius: 10,
                            border: "1px solid rgba(120,200,140,0.25)",
                            background: "rgba(240,255,245,0.4)",
                          }}
                        >
                          <div
                            style={{
                              fontSize: "0.78rem",
                              fontWeight: 650,
                              color: "#2a6a3a",
                              marginBottom: 6,
                            }}
                          >
                            Your outreach letter is ready to paste
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              const siteUrl = typeof window !== "undefined" ? window.location.origin : "";
                              const letter = buildOutreachMessage({
                                businessName: draft.business_name,
                                listingUrl: `${siteUrl}/edit/${draft.listingId}`,
                                seederName: seederName || undefined,
                              });
                              navigator.clipboard.writeText(letter);
                            }}
                            style={{
                              padding: "6px 14px",
                              borderRadius: 999,
                              border: "1px solid rgba(42,106,58,0.2)",
                              background: "rgba(240,255,245,0.5)",
                              color: "#2a6a3a",
                              fontSize: "0.75rem",
                              fontWeight: 600,
                              cursor: "pointer",
                            }}
                          >
                            Copy letter to clipboard
                          </button>
                        </div>
                      )}

                      {!isPlaced && (
                        <>
                          {/* Fields */}
                          <div style={{ display: "grid", gap: 10, marginBottom: 14 }}>
                            <div>
                              <label style={{ fontSize: "0.78rem", fontWeight: 600, color: "#0d2a4a", display: "block", marginBottom: 4 }}>Business name</label>
                              <input
                                style={inputStyle}
                                value={draft.business_name}
                                onChange={(e) => updateDraft(draft.id, "business_name", e.target.value)}
                                disabled={isPlacing}
                              />
                              {/* Per-card duplicate detection banner */}
                              {cardDupMatches[draft.id] && !cardDupDismissed[draft.id] && (
                                <div
                                  style={{
                                    marginTop: 6,
                                    padding: "9px 12px",
                                    borderRadius: 8,
                                    background: "rgba(255,248,220,0.95)",
                                    border: "1px solid rgba(255,200,80,0.35)",
                                    fontSize: "0.78rem",
                                    color: "#7a5a00",
                                    display: "flex",
                                    alignItems: "flex-start",
                                    gap: 8,
                                  }}
                                >
                                  <span style={{ flex: 1 }}>
                                    May already exist as{" "}
                                    <strong>{cardDupMatches[draft.id]!.title}</strong> in{" "}
                                    <strong>{cardDupMatches[draft.id]!.city}</strong>.{" "}
                                    <a
                                      href={`/edit/${cardDupMatches[draft.id]!.id}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      style={{ color: "#8a6d2a", fontWeight: 600, textDecoration: "underline" }}
                                    >
                                      View →
                                    </a>
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => setCardDupDismissed((prev) => ({ ...prev, [draft.id]: true }))}
                                    style={{
                                      background: "none",
                                      border: "none",
                                      color: "#9a7a3a",
                                      cursor: "pointer",
                                      fontSize: "1rem",
                                      lineHeight: 1,
                                      padding: 0,
                                      flexShrink: 0,
                                    }}
                                    aria-label="Dismiss"
                                  >
                                    ×
                                  </button>
                                </div>
                              )}
                            </div>
                            <div>
                              <label style={{ fontSize: "0.78rem", fontWeight: 600, color: "#0d2a4a", display: "block", marginBottom: 4 }}>Description</label>
                              <textarea
                                style={{ ...inputStyle, resize: "vertical" }}
                                rows={3}
                                value={draft.description}
                                onChange={(e) => updateDraft(draft.id, "description", e.target.value)}
                                disabled={isPlacing}
                              />
                            </div>
                            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                              <div>
                                <label style={{ fontSize: "0.78rem", fontWeight: 600, color: "#0d2a4a", display: "block", marginBottom: 4 }}>City</label>
                                <input style={inputStyle} value={draft.city} onChange={(e) => updateDraft(draft.id, "city", e.target.value)} disabled={isPlacing} />
                              </div>
                              <div>
                                <label style={{ fontSize: "0.78rem", fontWeight: 600, color: "#0d2a4a", display: "block", marginBottom: 4 }}>State</label>
                                <select
                                  style={{ ...inputStyle, appearance: "none" }}
                                  value={STATES.includes(draft.state) ? draft.state : ""}
                                  onChange={(e) => updateDraft(draft.id, "state", e.target.value)}
                                  disabled={isPlacing}
                                >
                                  <option value="">Select</option>
                                  {STATES.map((s) => (
                                    <option key={s} value={s}>{s}</option>
                                  ))}
                                </select>
                                {draft.state && !STATES.includes(draft.state) && (
                                  <div style={{ fontSize: "0.72rem", color: "#9b2222", marginTop: 4 }}>
                                    &quot;{draft.state}&quot; not recognized — please select from the list
                                  </div>
                                )}
                              </div>
                            </div>
                            <div>
                              {draft.venue_name && (
                                <div style={{ fontSize: "0.72rem", color: "#6b7c94", marginBottom: 4, fontStyle: "italic" }}>
                                  Venue: {draft.venue_name}
                                </div>
                              )}
                              <label style={{ fontSize: "0.78rem", fontWeight: 600, color: "#0d2a4a", display: "block", marginBottom: 4 }}>
                                Venue / location name{" "}
                                <span style={{ fontWeight: 400, color: "#6b7c94" }}>(optional)</span>
                              </label>
                              <input
                                style={inputStyle}
                                value={draft.venue_name || ""}
                                onChange={(e) => updateDraft(draft.id, "venue_name", e.target.value)}
                                disabled={isPlacing}
                                placeholder="e.g., Yachats Commons — never sent to map engine"
                              />
                            </div>
                            <div>
                              <label style={{ fontSize: "0.78rem", fontWeight: 600, color: "#0d2a4a", display: "block", marginBottom: 4 }}>Address <span style={{ fontWeight: 400, color: "#9b2222" }}>(required)</span></label>
                              <input style={inputStyle} value={draft.address} onChange={(e) => updateDraft(draft.id, "address", e.target.value)} disabled={isPlacing} />
                            </div>
                            <div>
                              <label style={{ fontSize: "0.78rem", fontWeight: 600, color: "#0d2a4a", display: "block", marginBottom: 4 }}>
                                ZIP{" "}
                                <span style={{ fontWeight: 400, color: "#6b7c94" }}>(optional)</span>
                              </label>
                              <input
                                style={{ ...inputStyle, maxWidth: 140 }}
                                value={draft.zip || ""}
                                onChange={(e) => updateDraft(draft.id, "zip", e.target.value)}
                                disabled={isPlacing}
                                placeholder="e.g., 97498"
                              />
                            </div>

                            {/* Multi-location checkbox */}
                            <div>
                              <label
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: 8,
                                  fontSize: "0.82rem",
                                  color: "#0d2a4a",
                                  cursor: isPlacing ? "default" : "pointer",
                                }}
                              >
                                <input
                                  type="checkbox"
                                  checked={draft.isMultiLocation}
                                  onChange={() => {
                                    const next = !draft.isMultiLocation;
                                    setDrafts((prev) =>
                                      prev.map((d) =>
                                        d.id !== draft.id
                                          ? d
                                          : {
                                              ...d,
                                              isMultiLocation: next,
                                              multiLocationType: next ? "same_team" : null,
                                              extraLocations:
                                                next && d.extraLocations.length === 0
                                                  ? [{ id: `loc-${nextId++}`, address: "", city: "", state: "" }]
                                                  : d.extraLocations,
                                            }
                                      )
                                    );
                                  }}
                                  disabled={isPlacing}
                                />
                                This business has more than one location
                              </label>
                            </div>

                            {draft.isMultiLocation && (
                              <div style={{ display: "flex", flexDirection: "column", gap: 10, paddingLeft: 4 }}>
                                {/* Branching radios */}
                                <div style={{ display: "flex", flexDirection: "column", gap: 6, paddingLeft: 20 }}>
                                  <label
                                    style={{
                                      display: "flex",
                                      alignItems: "center",
                                      gap: 8,
                                      fontSize: "0.82rem",
                                      color: "#0d2a4a",
                                      cursor: isPlacing ? "default" : "pointer",
                                    }}
                                  >
                                    <input
                                      type="radio"
                                      name={`multiLocationType-${draft.id}`}
                                      value="same_team"
                                      checked={draft.multiLocationType === "same_team"}
                                      onChange={() => updateDraft(draft.id, "multiLocationType", "same_team")}
                                      disabled={isPlacing}
                                    />
                                    Same steward — one listing, multiple locations
                                  </label>
                                  <label
                                    style={{
                                      display: "flex",
                                      alignItems: "center",
                                      gap: 8,
                                      fontSize: "0.82rem",
                                      color: "#0d2a4a",
                                      cursor: isPlacing ? "default" : "pointer",
                                    }}
                                  >
                                    <input
                                      type="radio"
                                      name={`multiLocationType-${draft.id}`}
                                      value="independent"
                                      checked={draft.multiLocationType === "independent"}
                                      onChange={() => updateDraft(draft.id, "multiLocationType", "independent")}
                                      disabled={isPlacing}
                                    />
                                    Independently owned — place as separate listings
                                  </label>
                                </div>

                                {draft.multiLocationType === "independent" && (
                                  <p style={{ fontSize: "0.78rem", color: "#6b7c94", margin: "0 0 0 20px", fontStyle: "italic" }}>
                                    Add each location as its own card in the batch instead.
                                  </p>
                                )}

                                {draft.multiLocationType === "same_team" && (
                                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                                    <div style={{ fontSize: "0.78rem", fontWeight: 600, color: "#0d2a4a" }}>
                                      Additional locations
                                    </div>
                                    {draft.extraLocations.map((loc, locIdx) => (
                                      <div
                                        key={loc.id}
                                        style={{
                                          padding: "12px 14px",
                                          borderRadius: 10,
                                          border: "1px solid rgba(100,150,220,0.2)",
                                          background: "rgba(255,255,255,0.55)",
                                        }}
                                      >
                                        <div
                                          style={{
                                            display: "flex",
                                            justifyContent: "space-between",
                                            alignItems: "center",
                                            marginBottom: 8,
                                          }}
                                        >
                                          <span style={{ fontSize: "0.75rem", fontWeight: 600, color: "#6b7c94" }}>
                                            Location {locIdx + 2}
                                          </span>
                                          {draft.extraLocations.length > 1 && (
                                            <button
                                              type="button"
                                              onClick={() => removeExtraLocation(draft.id, loc.id)}
                                              disabled={isPlacing}
                                              style={{
                                                background: "none",
                                                border: "none",
                                                color: "#9b5a5a",
                                                cursor: isPlacing ? "default" : "pointer",
                                                fontSize: "0.78rem",
                                              }}
                                            >
                                              Remove
                                            </button>
                                          )}
                                        </div>
                                        <div style={{ display: "grid", gap: 8 }}>
                                          <div>
                                            <label style={{ fontSize: "0.75rem", fontWeight: 600, color: "#0d2a4a", display: "block", marginBottom: 3 }}>
                                              Venue / location name{" "}
                                              <span style={{ fontWeight: 400, color: "#6b7c94" }}>(optional)</span>
                                            </label>
                                            <input
                                              style={inputStyle}
                                              value={loc.venue_name || ""}
                                              onChange={(e) => updateExtraLocation(draft.id, loc.id, "venue_name", e.target.value)}
                                              disabled={isPlacing}
                                              placeholder="e.g., Yachats Commons"
                                            />
                                          </div>
                                          <div>
                                            <label style={{ fontSize: "0.75rem", fontWeight: 600, color: "#0d2a4a", display: "block", marginBottom: 3 }}>
                                              Address{" "}
                                              <span style={{ fontWeight: 400, color: "#6b7c94" }}>(optional)</span>
                                            </label>
                                            <input
                                              style={inputStyle}
                                              value={loc.address}
                                              onChange={(e) => updateExtraLocation(draft.id, loc.id, "address", e.target.value)}
                                              disabled={isPlacing}
                                            />
                                          </div>
                                          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                                            <div>
                                              <label style={{ fontSize: "0.75rem", fontWeight: 600, color: "#0d2a4a", display: "block", marginBottom: 3 }}>
                                                City <span style={{ color: "#9b2222" }}>*</span>
                                              </label>
                                              <input
                                                style={inputStyle}
                                                value={loc.city}
                                                onChange={(e) => updateExtraLocation(draft.id, loc.id, "city", e.target.value)}
                                                disabled={isPlacing}
                                              />
                                            </div>
                                            <div>
                                              <label style={{ fontSize: "0.75rem", fontWeight: 600, color: "#0d2a4a", display: "block", marginBottom: 3 }}>
                                                State <span style={{ color: "#9b2222" }}>*</span>
                                              </label>
                                              <select
                                                style={{ ...inputStyle, appearance: "none" }}
                                                value={STATES.includes(loc.state) ? loc.state : ""}
                                                onChange={(e) => updateExtraLocation(draft.id, loc.id, "state", e.target.value)}
                                                disabled={isPlacing}
                                              >
                                                <option value="">Select</option>
                                                {STATES.map((s) => (
                                                  <option key={s} value={s}>{s}</option>
                                                ))}
                                              </select>
                                            </div>
                                          </div>
                                          <div>
                                            <label style={{ fontSize: "0.75rem", fontWeight: 600, color: "#0d2a4a", display: "block", marginBottom: 3 }}>
                                              ZIP{" "}
                                              <span style={{ fontWeight: 400, color: "#6b7c94" }}>(optional)</span>
                                            </label>
                                            <input
                                              style={{ ...inputStyle, maxWidth: 120 }}
                                              value={loc.zip || ""}
                                              onChange={(e) => updateExtraLocation(draft.id, loc.id, "zip", e.target.value)}
                                              disabled={isPlacing}
                                            />
                                          </div>
                                        </div>
                                      </div>
                                    ))}
                                    <button
                                      type="button"
                                      onClick={() => addExtraLocation(draft.id)}
                                      disabled={isPlacing}
                                      style={{
                                        alignSelf: "flex-start",
                                        padding: "7px 14px",
                                        borderRadius: 999,
                                        border: "1px dashed rgba(100,150,220,0.4)",
                                        background: "rgba(255,255,255,0.5)",
                                        color: "#3a5a7a",
                                        fontSize: "0.8rem",
                                        cursor: isPlacing ? "default" : "pointer",
                                      }}
                                    >
                                      + Add location
                                    </button>
                                  </div>
                                )}
                              </div>
                            )}

                            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                              <div>
                                <label style={{ fontSize: "0.78rem", fontWeight: 600, color: "#0d2a4a", display: "block", marginBottom: 4 }}>Website</label>
                                <input style={inputStyle} value={draft.website} onChange={(e) => updateDraft(draft.id, "website", e.target.value)} disabled={isPlacing} />
                              </div>
                              <div>
                                <label style={{ fontSize: "0.78rem", fontWeight: 600, color: "#0d2a4a", display: "block", marginBottom: 4 }}>
                                  Steward email{" "}
                                  <span style={{ fontWeight: 400, color: draft.no_public_email ? "#6b7c94" : "#9b2222" }}>
                                    {draft.no_public_email ? "(not needed — no public email checked)" : "(required, unless no public email)"}
                                  </span>
                                </label>
                                <input
                                  style={{ ...inputStyle, opacity: draft.no_public_email ? 0.4 : 1 }}
                                  value={draft.steward_email}
                                  onChange={(e) => updateDraft(draft.id, "steward_email", e.target.value)}
                                  disabled={isPlacing || draft.no_public_email}
                                />
                                {(() => {
                                  if (draft.no_public_email) return null;
                                  const trimmedEmail = draft.steward_email.trim().toLowerCase();
                                  if (!trimmedEmail) return null;
                                  const dbMatches = cardEmailMatches[draft.id] ?? [];
                                  const batchMatches = drafts.filter(
                                    (d) => d.id !== draft.id && d.steward_email.trim().toLowerCase() === trimmedEmail
                                  );
                                  if (cardEmailDismissed[draft.id] || (dbMatches.length === 0 && batchMatches.length === 0)) return null;
                                  return (
                                    <div
                                      style={{
                                        marginTop: 6,
                                        padding: "9px 12px",
                                        borderRadius: 8,
                                        background: "rgba(220,235,255,0.95)",
                                        border: "1px solid rgba(100,150,220,0.35)",
                                        fontSize: "0.78rem",
                                        color: "#2a4a6b",
                                        display: "flex",
                                        alignItems: "flex-start",
                                        gap: 8,
                                      }}
                                    >
                                      <span style={{ flex: 1 }}>
                                        This email is already used by{" "}
                                        {[
                                          ...dbMatches.map((m) => `${m.title} (${m.city})`),
                                          ...batchMatches.map((d) => `${d.business_name || "another card in this batch"}`),
                                        ].join(", ")}
                                        . If that&apos;s an intentional shared contact, no action needed — this is just a heads-up.
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => setCardEmailDismissed((prev) => ({ ...prev, [draft.id]: true }))}
                                        style={{ background: "none", border: "none", color: "#2a4a6b", cursor: "pointer", fontSize: "0.9rem", lineHeight: 1, padding: 0 }}
                                        aria-label="Dismiss"
                                      >
                                        ×
                                      </button>
                                    </div>
                                  );
                                })()}
                              </div>
                            </div>

                            {/* No public email checkbox */}
                            <div>
                              <label
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: 8,
                                  fontSize: "0.82rem",
                                  color: "#0d2a4a",
                                  cursor: isPlacing ? "default" : "pointer",
                                }}
                              >
                                <input
                                  type="checkbox"
                                  checked={draft.no_public_email}
                                  onChange={() =>
                                    updateDraft(draft.id, "no_public_email", !draft.no_public_email)
                                  }
                                  disabled={isPlacing}
                                />
                                No public email — uses a contact form
                              </label>
                            </div>

                            {/* Category pills */}
                            <div>
                              <label style={{ fontSize: "0.78rem", fontWeight: 600, color: "#0d2a4a", display: "block", marginBottom: 6 }}>
                                Category{" "}
                                <span style={{ fontWeight: 400, color: "#6b7c94" }}>
                                  {draft.category.length >= 5 ? "(5 maximum)" : "(up to 5)"}
                                </span>
                              </label>
                              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                                {CATEGORIES.map((cat) => {
                                  const sel = draft.category.includes(cat);
                                  const dis = !sel && draft.category.length >= 5;
                                  return (
                                    <button
                                      key={cat}
                                      type="button"
                                      onClick={() => !dis && !isPlacing && toggleCategory(draft.id, cat)}
                                      style={{
                                        borderRadius: 999,
                                        border: sel ? "1px solid rgba(255,200,80,0.45)" : "1px solid rgba(100,150,220,0.22)",
                                        padding: "6px 10px",
                                        fontSize: "0.78rem",
                                        cursor: dis || isPlacing ? "default" : "pointer",
                                        background: sel ? "rgba(255,216,107,0.18)" : "rgba(255,255,255,0.7)",
                                        color: sel ? "#7a4f00" : "#3a5a7a",
                                        opacity: dis ? 0.4 : 1,
                                      }}
                                    >
                                      {cat}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>

                            {/* Practice pills */}
                            <div>
                              <label style={{ fontSize: "0.78rem", fontWeight: 600, color: "#0d2a4a", display: "block", marginBottom: 6 }}>
                                Practices / Values <span style={{ fontWeight: 400, color: "#9b2222" }}>(at least one required)</span>
                              </label>
                              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                                {PRACTICES.map((prac) => {
                                  const sel = draft.practices.includes(prac);
                                  return (
                                    <button
                                      key={prac}
                                      type="button"
                                      onClick={() => !isPlacing && togglePractice(draft.id, prac)}
                                      style={{
                                        borderRadius: 999,
                                        border: sel ? "1px solid rgba(255,200,80,0.45)" : "1px solid rgba(100,150,220,0.22)",
                                        padding: "6px 10px",
                                        fontSize: "0.78rem",
                                        cursor: isPlacing ? "default" : "pointer",
                                        background: sel ? "rgba(255,216,107,0.18)" : "rgba(255,255,255,0.7)",
                                        color: sel ? "#7a4f00" : "#3a5a7a",
                                      }}
                                    >
                                      {prac}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          </div>

                          {/* Actions */}
                          <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
                            <button
                              type="button"
                              onClick={() => requestPlacement(draft.id)}
                              disabled={!canPlace || isPlacing}
                              style={{
                                padding: "10px 20px",
                                borderRadius: 999,
                                border: "none",
                                background: !canPlace || isPlacing ? "rgba(255,216,107,0.4)" : "#FFD86B",
                                color: "#1a2a0e",
                                fontWeight: 700,
                                fontSize: "0.88rem",
                                cursor: !canPlace || isPlacing ? "not-allowed" : "pointer",
                                boxShadow: canPlace && !isPlacing
                                  ? "0 0 20px rgba(255,216,107,0.25), 0 4px 14px rgba(255,200,80,0.18)"
                                  : "none",
                              }}
                            >
                              {isPlacing ? "Placing..." : "Accept and place"}
                            </button>
                            <button
                              type="button"
                              onClick={() => skipDraft(draft.id)}
                              disabled={isPlacing}
                              style={{
                                background: "none",
                                border: "none",
                                color: "#6b7c94",
                                fontSize: "0.85rem",
                                cursor: isPlacing ? "default" : "pointer",
                              }}
                            >
                              Skip
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Completion */}
              {allDone && (
                <div
                  style={{
                    textAlign: "center",
                    marginTop: 28,
                    padding: "16px 0",
                    fontSize: "0.9rem",
                    color: "#2a6a3a",
                  }}
                >
                  <p style={{ margin: "0 0 16px", fontWeight: 600 }}>
                    Batch complete. {placed} placed, {skipped} skipped.
                  </p>
                  <div style={{ display: "flex", justifyContent: "center", gap: 14, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      onClick={() => {
                        setRawJson("");
                        setDrafts([]);
                        setStage("input");
                      }}
                      style={{
                        padding: "12px 24px",
                        borderRadius: 999,
                        border: "none",
                        background: "#FFD86B",
                        color: "#1a2a0e",
                        fontWeight: 700,
                        fontSize: "0.95rem",
                        cursor: "pointer",
                        boxShadow:
                          "0 0 20px rgba(255,216,107,0.25), 0 4px 14px rgba(255,200,80,0.18)",
                      }}
                    >
                      Place another batch
                    </button>
                    <Link
                      href={`/${handle}`}
                      style={{
                        display: "inline-block",
                        padding: "10px 18px",
                        borderRadius: 999,
                        border: "1px solid rgba(138,109,42,0.2)",
                        background: "rgba(255,248,230,0.35)",
                        color: "rgba(138,109,42,0.7)",
                        fontWeight: 600,
                        fontSize: "0.82rem",
                        textDecoration: "none",
                      }}
                    >
                      Return to dashboard
                    </Link>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Place-confirm modal */}
      {confirmPendingId !== null && (() => {
        const pending = drafts.find((d) => d.id === confirmPendingId);
        if (!pending) return null;
        const willEmail = pending.steward_email && !pending.no_public_email;
        return (
          <PlaceConfirmModal
            businessName={pending.business_name}
            willEmail={!!willEmail}
            onContinue={handleConfirmContinue}
            onSkip={handleConfirmSkip}
          />
        );
      })()}
    </main>
  );
}

function PlaceConfirmModal({
  businessName,
  willEmail,
  onContinue,
  onSkip,
}: {
  businessName: string;
  willEmail: boolean;
  onContinue: (dontShowAgain: boolean) => void;
  onSkip: () => void;
}) {
  const [dontShowAgain, setDontShowAgain] = useState(false);

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 999,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "rgba(10,30,60,0.45)",
        backdropFilter: "blur(4px)",
      }}
    >
      <div
        style={{
          background: "#fff",
          borderRadius: 18,
          padding: "28px 32px",
          maxWidth: 420,
          width: "90%",
          boxShadow: "0 8px 40px rgba(10,30,60,0.22)",
        }}
      >
        <p style={{ margin: "0 0 6px", fontWeight: 700, fontSize: "1rem", color: "#0d2a4a" }}>
          Place &ldquo;{businessName}&rdquo;?
        </p>
        <p style={{ margin: "0 0 20px", fontSize: "0.88rem", color: "#3a5a7a", lineHeight: 1.5 }}>
          This will add it to the map
          {willEmail ? " and send Email 1 to the steward" : ""}.
        </p>
        <div style={{ display: "flex", gap: 10, marginBottom: 16 }}>
          <button
            type="button"
            onClick={() => onContinue(dontShowAgain)}
            style={{
              flex: 1,
              padding: "10px 0",
              borderRadius: 999,
              border: "none",
              background: "#FFD86B",
              color: "#1a2a0e",
              fontWeight: 700,
              fontSize: "0.88rem",
              cursor: "pointer",
            }}
          >
            Continue
          </button>
          <button
            type="button"
            onClick={onSkip}
            style={{
              padding: "10px 18px",
              borderRadius: 999,
              border: "1px solid rgba(100,150,220,0.3)",
              background: "none",
              color: "#6b7c94",
              fontSize: "0.88rem",
              cursor: "pointer",
            }}
          >
            Skip
          </button>
        </div>
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "0.8rem", color: "#6b7c94", cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={dontShowAgain}
            onChange={(e) => setDontShowAgain(e.target.checked)}
          />
          Don&rsquo;t show this message again
        </label>
      </div>
    </div>
  );
}
