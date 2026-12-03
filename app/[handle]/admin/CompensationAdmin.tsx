"use client";

import { useEffect, useState, useCallback } from "react";

// ── Types ────────────────────────────────────────────────────

type ReferralRow = {
  id: string;
  seeder_id: string;
  tier: string | null;
  amount: number | null;
  payout_amount: number | null;
  months_confirmed: number | null;
  refunded_cents: number | null;
  needs_review: boolean | null;
  review_note: string | null;
  status: string | null;
  source: string | null;
  founder_email: string | null;
  founder_name: string | null;
  created_at: string;
  seeder_name?: string | null;
};

type PayoutRow = {
  id: string;
  seeder_id: string;
  amount_cents: number;
  method: string;
  paid_at: string;
  notes: string | null;
};

type SeederSummary = {
  id: string;
  name: string | null;
  email: string;
  url_handle: string;
  active: boolean;
  confirmedEarnedCents: number;
  projectedRemainingCents: number;
  needsReviewCount: number;
  paidOutCents: number;
  outstandingCents: number;
  referrals: ReferralRow[];
  payouts: PayoutRow[];
};

type Inquiry = {
  id: string;
  name: string;
  email: string;
  gift_range: string;
  message: string | null;
  status: string;
  created_at: string;
  referral_code: string | null;
  seeder_id: string | null;
  seeder_name: string | null;
  received_amount_cents: number | null;
  received_at: string | null;
  payment_method: string | null;
  seeder_referral_id: string | null;
};

type DashboardData = {
  seeders: SeederSummary[];
  inquiries: Inquiry[];
  needsReview: ReferralRow[];
};

// ── Shared styles (matching ConstellationAdmin/AffiliatesAdmin) ──

const inputStyle: React.CSSProperties = {
  width: "100%",
  padding: "10px 14px",
  borderRadius: 10,
  border: "1px solid rgba(100,150,220,0.2)",
  background: "rgba(255,255,255,0.6)",
  color: "#0d2a4a",
  fontSize: "0.9rem",
  outline: "none",
  boxSizing: "border-box",
};

const cardStyle: React.CSSProperties = {
  borderRadius: 12,
  border: "1px solid rgba(100,150,220,0.15)",
  background: "rgba(255,255,255,0.5)",
  padding: "14px 18px",
  marginBottom: 12,
};

const goldBtn: React.CSSProperties = {
  background: "#FFD86B",
  color: "#1a2a0e",
  fontWeight: 700,
  borderRadius: 999,
  border: "none",
  padding: "10px 20px",
  cursor: "pointer",
  fontSize: "0.9rem",
};

const smallBtn: React.CSSProperties = {
  background: "none",
  border: "1px solid rgba(100,150,220,0.2)",
  borderRadius: 8,
  padding: "6px 14px",
  fontSize: "0.8rem",
  color: "#4a5d73",
  cursor: "pointer",
};

const sectionHeading: React.CSSProperties = {
  fontSize: "1rem",
  fontWeight: 700,
  color: "#0d2a4a",
  margin: "28px 0 12px",
};

function money(cents: number | null | undefined): string {
  return `$${((cents ?? 0) / 100).toFixed(2)}`;
}

const SOURCE_LABELS: Record<string, string> = {
  referral_link: "Contribution link",
  listing_conversion: "Placed listing",
  bridge_manual: "Bridge the Commons",
  in_person_manual: "In-person (manual)",
};

export default function CompensationAdmin() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/compensation");
      if (!res.ok) throw new Error("Failed to load compensation data.");
      const json = await res.json();
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) return <p style={{ color: "#4a5d73" }}>Loading…</p>;
  if (error) return <p style={{ color: "#b23b3b" }}>{error}</p>;
  if (!data) return null;

  const totalOutstanding = data.seeders.reduce((sum, s) => sum + s.outstandingCents, 0);
  const pendingInquiries = data.inquiries.filter((i) => !i.received_amount_cents);
  const receivedInquiries = data.inquiries.filter((i) => i.received_amount_cents);

  return (
    <div>
      {/* ── Overview ── */}
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 8 }}>
        <div style={{ ...cardStyle, flex: "1 1 160px", margin: 0 }}>
          <div style={{ fontSize: "1.3rem", fontWeight: 700, color: "#0d2a4a" }}>
            {money(totalOutstanding)}
          </div>
          <div style={{ fontSize: "0.78rem", color: "#5a6b80" }}>Total outstanding across all seeders</div>
        </div>
        <div style={{ ...cardStyle, flex: "1 1 160px", margin: 0 }}>
          <div style={{ fontSize: "1.3rem", fontWeight: 700, color: "#0d2a4a" }}>{data.needsReview.length}</div>
          <div style={{ fontSize: "0.78rem", color: "#5a6b80" }}>Contributions needing review</div>
        </div>
        <div style={{ ...cardStyle, flex: "1 1 160px", margin: 0 }}>
          <div style={{ fontSize: "1.3rem", fontWeight: 700, color: "#0d2a4a" }}>{pendingInquiries.length}</div>
          <div style={{ fontSize: "0.78rem", color: "#5a6b80" }}>Bridge inquiries awaiting receipt</div>
        </div>
      </div>

      {data.needsReview.length > 0 && (
        <>
          <h3 style={sectionHeading}>Needs review</h3>
          {data.needsReview.map((r) => (
            <div key={r.id} style={{ ...cardStyle, borderColor: "rgba(255,216,107,0.6)", background: "rgba(255,248,230,0.5)" }}>
              <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                <span style={{ color: "#0d2a4a", fontWeight: 600 }}>
                  {r.founder_name || r.founder_email} &middot; {money(r.amount)}
                </span>
                <span style={{ fontSize: "0.8rem", color: "#5a6b80" }}>{r.seeder_name}</span>
              </div>
              <p style={{ fontSize: "0.85rem", color: "#4a5d73", margin: "6px 0 0" }}>{r.review_note}</p>
            </div>
          ))}
        </>
      )}

      <h3 style={sectionHeading}>Seeders</h3>
      {data.seeders.map((s) => (
        <SeederRow key={s.id} seeder={s} onChanged={load} />
      ))}

      <h3 style={sectionHeading}>Bridge the Commons</h3>
      {pendingInquiries.length === 0 ? (
        <p style={{ fontSize: "0.88rem", color: "#4a5d73", fontStyle: "italic" }}>No inquiries awaiting a recorded gift.</p>
      ) : (
        pendingInquiries.map((i) => (
          <BridgeInquiryRow key={i.id} inquiry={i} seeders={data.seeders} onChanged={load} />
        ))
      )}
      {receivedInquiries.length > 0 && (
        <details style={{ marginTop: 10 }}>
          <summary style={{ cursor: "pointer", fontSize: "0.85rem", color: "#5a6b80" }}>
            {receivedInquiries.length} received
          </summary>
          <div style={{ marginTop: 10 }}>
            {receivedInquiries.map((i) => (
              <div key={i.id} style={cardStyle}>
                <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                  <span style={{ color: "#0d2a4a" }}>{i.name} &middot; {i.email}</span>
                  <span style={{ color: "#5a6b80", fontSize: "0.85rem" }}>
                    {money(i.received_amount_cents)} on {i.received_at} ({i.payment_method})
                  </span>
                </div>
                {i.seeder_name && (
                  <p style={{ fontSize: "0.82rem", color: "#5a6b80", margin: "4px 0 0" }}>
                    Credited to {i.seeder_name}
                  </p>
                )}
              </div>
            ))}
          </div>
        </details>
      )}

      <h3 style={sectionHeading}>Manual in-person attribution</h3>
      <ManualAttributionForm seeders={data.seeders} onChanged={load} />

      <h3 style={sectionHeading}>Record a payout</h3>
      <PayoutForm seeders={data.seeders} onChanged={load} />
    </div>
  );
}

// ── Seeder row (expandable) ──────────────────────────────────

function SeederRow({ seeder, onChanged }: { seeder: SeederSummary; onChanged: () => void }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div style={cardStyle}>
      <div
        style={{ display: "flex", justifyContent: "space-between", alignItems: "center", cursor: "pointer", gap: 10, flexWrap: "wrap" }}
        onClick={() => setExpanded((e) => !e)}
      >
        <span style={{ color: "#0d2a4a", fontWeight: 600 }}>
          {seeder.name || seeder.email}
          {seeder.needsReviewCount > 0 && (
            <span style={{ color: "#8a5a2a", fontWeight: 400, fontSize: "0.8rem" }}>
              {" "}
              &middot; {seeder.needsReviewCount} needs review
            </span>
          )}
        </span>
        <span style={{ fontSize: "0.85rem", color: "#5a6b80" }}>
          Earned {money(seeder.confirmedEarnedCents)} &middot; Paid {money(seeder.paidOutCents)} &middot;{" "}
          <strong style={{ color: seeder.outstandingCents > 0 ? "#b23b3b" : "#2a7a4a" }}>
            Owed {money(seeder.outstandingCents)}
          </strong>
        </span>
      </div>

      {expanded && (
        <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 6 }}>
          {seeder.referrals.length === 0 ? (
            <p style={{ fontSize: "0.82rem", color: "#5a6b80", fontStyle: "italic" }}>No contributions yet.</p>
          ) : (
            seeder.referrals.map((r) => (
              <div
                key={r.id}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  fontSize: "0.82rem",
                  color: "#4a5d73",
                  flexWrap: "wrap",
                  gap: 6,
                }}
              >
                <span>
                  {r.founder_name || r.founder_email} &middot; {SOURCE_LABELS[r.source || ""] || r.source}
                  {r.needs_review ? " (needs review)" : ""}
                </span>
                <span>
                  {r.tier === "gift"
                    ? money(r.amount)
                    : `${r.months_confirmed ?? 0}/12 mo &middot; ${money(r.payout_amount)}/mo`}
                </span>
              </div>
            ))
          )}
          {seeder.payouts.length > 0 && (
            <>
              <div style={{ fontSize: "0.78rem", color: "#5a6b80", marginTop: 8, fontWeight: 650 }}>Payments made</div>
              {seeder.payouts.map((p) => (
                <div key={p.id} style={{ display: "flex", justifyContent: "space-between", fontSize: "0.8rem", color: "#4a5d73" }}>
                  <span>{p.paid_at} &middot; {p.method}{p.notes ? ` — ${p.notes}` : ""}</span>
                  <span>{money(p.amount_cents)}</span>
                </div>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}

// ── Bridge inquiry row with "record received" action ────────

function BridgeInquiryRow({
  inquiry,
  seeders,
  onChanged,
}: {
  inquiry: Inquiry;
  seeders: SeederSummary[];
  onChanged: () => void;
}) {
  const [showForm, setShowForm] = useState(false);
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [method, setMethod] = useState("");
  const [seederId, setSeederId] = useState(inquiry.seeder_id || "");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setFormError(null);
    const amountCents = Math.round(parseFloat(amount) * 100);
    const res = await fetch("/api/admin/compensation/bridge-received", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        inquiryId: inquiry.id,
        seederId: seederId || null,
        amountCents,
        receivedAt: date,
        paymentMethod: method,
      }),
    });
    const json = await res.json().catch(() => ({}));
    setSubmitting(false);
    if (!res.ok) {
      setFormError(json.error || "Failed to record.");
      return;
    }
    onChanged();
  }

  return (
    <div style={cardStyle}>
      <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
        <span style={{ color: "#0d2a4a" }}>
          {inquiry.name} &middot; {inquiry.email} &middot; {inquiry.gift_range}
        </span>
        <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
          {inquiry.seeder_name && (
            <span style={{ fontSize: "0.8rem", color: "#5a6b80" }}>via {inquiry.seeder_name}</span>
          )}
          <button type="button" style={smallBtn} onClick={() => setShowForm((v) => !v)}>
            {showForm ? "Cancel" : "Record received"}
          </button>
        </span>
      </div>
      {inquiry.message && (
        <p style={{ fontSize: "0.82rem", color: "#5a6b80", margin: "6px 0 0" }}>{inquiry.message}</p>
      )}

      {showForm && (
        <form onSubmit={handleSubmit} style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 8 }}>
          <input
            type="number"
            step="0.01"
            min="0"
            placeholder="Amount received ($)"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            required
            style={inputStyle}
          />
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required style={inputStyle} />
          <input
            type="text"
            placeholder="Payment method (check, wire, Venmo...)"
            value={method}
            onChange={(e) => setMethod(e.target.value)}
            required
            style={inputStyle}
          />
          <select value={seederId} onChange={(e) => setSeederId(e.target.value)} style={inputStyle}>
            <option value="">No seeder credit</option>
            {seeders.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name || s.email}
              </option>
            ))}
          </select>
          {formError && <p style={{ color: "#b23b3b", fontSize: "0.85rem", margin: 0 }}>{formError}</p>}
          <button type="submit" disabled={submitting} style={goldBtn}>
            {submitting ? "Saving…" : "Save"}
          </button>
        </form>
      )}
    </div>
  );
}

// ── Manual in-person attribution form ────────────────────────

function ManualAttributionForm({ seeders, onChanged }: { seeders: SeederSummary[]; onChanged: () => void }) {
  const [email, setEmail] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchResult, setSearchResult] = useState<{
    founder: { name: string; email: string; tier: string; amount: number; subscription_status: string | null };
    alreadyAttributed: boolean;
  } | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [seederId, setSeederId] = useState("");
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    setSearching(true);
    setSearchError(null);
    setSearchResult(null);
    setSubmitSuccess(null);
    const res = await fetch(`/api/admin/compensation/search-founder?email=${encodeURIComponent(email)}`);
    const json = await res.json().catch(() => ({}));
    setSearching(false);
    if (!res.ok) {
      setSearchError(json.error || "Not found.");
      return;
    }
    setSearchResult(json);
  }

  async function handleAttribute(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setSubmitError(null);
    const res = await fetch("/api/admin/compensation/manual-attribution", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ founderEmail: email, seederId, note }),
    });
    const json = await res.json().catch(() => ({}));
    setSubmitting(false);
    if (!res.ok) {
      setSubmitError(json.error || "Failed to attribute.");
      return;
    }
    setSubmitSuccess(
      json.monthsConfirmed != null
        ? `Attributed — ${json.monthsConfirmed} month(s) confirmed from Stripe's paid-invoice history.`
        : "Attributed."
    );
    setSearchResult(null);
    setEmail("");
    setNote("");
    setSeederId("");
    onChanged();
  }

  return (
    <div style={cardStyle}>
      <form onSubmit={handleSearch} style={{ display: "flex", gap: 8, marginBottom: searchResult ? 12 : 0 }}>
        <input
          type="email"
          placeholder="Founder's email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          style={inputStyle}
        />
        <button type="submit" disabled={searching} style={smallBtn}>
          {searching ? "Searching…" : "Find"}
        </button>
      </form>
      {searchError && <p style={{ color: "#b23b3b", fontSize: "0.85rem", margin: "8px 0 0" }}>{searchError}</p>}
      {submitSuccess && <p style={{ color: "#2a7a4a", fontSize: "0.85rem", margin: "8px 0 0" }}>{submitSuccess}</p>}

      {searchResult && (
        <div>
          <p style={{ fontSize: "0.88rem", color: "#0d2a4a", margin: "0 0 8px" }}>
            {searchResult.founder.name} &middot; {searchResult.founder.tier === "gift" ? "One-time gift" : searchResult.founder.tier}{" "}
            &middot; ${searchResult.founder.amount}
            {searchResult.founder.subscription_status ? ` (${searchResult.founder.subscription_status})` : ""}
          </p>
          {searchResult.alreadyAttributed ? (
            <p style={{ color: "#8a5a2a", fontSize: "0.85rem" }}>Already attributed to a seeder.</p>
          ) : (
            <form onSubmit={handleAttribute} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <select value={seederId} onChange={(e) => setSeederId(e.target.value)} required style={inputStyle}>
                <option value="">Select seeder…</option>
                {seeders.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name || s.email}
                  </option>
                ))}
              </select>
              <input
                type="text"
                placeholder="Note (optional)"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                style={inputStyle}
              />
              {submitError && <p style={{ color: "#b23b3b", fontSize: "0.85rem", margin: 0 }}>{submitError}</p>}
              <button type="submit" disabled={submitting} style={goldBtn}>
                {submitting ? "Attributing…" : "Attribute"}
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}

// ── Manual payout form ────────────────────────────────────────

function PayoutForm({ seeders, onChanged }: { seeders: SeederSummary[]; onChanged: () => void }) {
  const [seederId, setSeederId] = useState("");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    const amountCents = Math.round(parseFloat(amount) * 100);
    const res = await fetch("/api/admin/compensation/payout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ seederId, amountCents, method, paidAt: date, notes }),
    });
    const json = await res.json().catch(() => ({}));
    setSubmitting(false);
    if (!res.ok) {
      setError(json.error || "Failed to record.");
      return;
    }
    setSuccess(true);
    setAmount("");
    setMethod("");
    setNotes("");
    onChanged();
  }

  return (
    <div style={cardStyle}>
      <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <select
          value={seederId}
          onChange={(e) => {
            setSeederId(e.target.value);
            setSuccess(false);
          }}
          required
          style={inputStyle}
        >
          <option value="">Select seeder…</option>
          {seeders.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name || s.email} (owed {money(s.outstandingCents)})
            </option>
          ))}
        </select>
        <input
          type="number"
          step="0.01"
          min="0"
          placeholder="Amount paid ($)"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          required
          style={inputStyle}
        />
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required style={inputStyle} />
        <input
          type="text"
          placeholder="Method (check, cash, Venmo...)"
          value={method}
          onChange={(e) => setMethod(e.target.value)}
          required
          style={inputStyle}
        />
        <input
          type="text"
          placeholder="Notes (optional)"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          style={inputStyle}
        />
        {error && <p style={{ color: "#b23b3b", fontSize: "0.85rem", margin: 0 }}>{error}</p>}
        {success && <p style={{ color: "#2a7a4a", fontSize: "0.85rem", margin: 0 }}>Payout recorded.</p>}
        <button type="submit" disabled={submitting} style={goldBtn}>
          {submitting ? "Saving…" : "Record payout"}
        </button>
      </form>
    </div>
  );
}
