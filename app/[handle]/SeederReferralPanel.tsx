"use client";

import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";

type Props = {
  joinUrl: string;
};

/**
 * Her personalized contribution link, front and center in the
 * dashboard — copy, native share (falls back to copy on desktop
 * browsers without the Web Share API), and a downloadable QR code for
 * in-person outreach. No account, no server round-trip: the QR is
 * generated client-side from the same link already shown above it.
 */
export default function SeederReferralPanel({ joinUrl }: Props) {
  const [copied, setCopied] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const copyTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(joinUrl, {
      width: 480,
      margin: 2,
      color: { dark: "#1a2a0e", light: "#ffffff" },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch((err) => console.error("QR generation failed:", err));
    return () => {
      cancelled = true;
    };
  }, [joinUrl]);

  useEffect(() => {
    return () => {
      if (copyTimeout.current) clearTimeout(copyTimeout.current);
    };
  }, []);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(joinUrl);
      setCopied(true);
      copyTimeout.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API unavailable — the link is still selectable text below.
    }
  }

  async function handleShare() {
    if (navigator.share) {
      try {
        await navigator.share({
          title: "Support Canary Commons",
          text: "I'd love for you to see this — join as a Founding Steward through my link:",
          url: joinUrl,
        });
      } catch {
        // User canceled the share sheet — not an error.
      }
    } else {
      handleCopy();
    }
  }

  function handleDownloadQr() {
    if (!qrDataUrl) return;
    const a = document.createElement("a");
    a.href = qrDataUrl;
    a.download = "canary-commons-contribution-qr.png";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  return (
    <div
      style={{
        borderRadius: 18,
        border: "1px solid rgba(255,216,107,0.35)",
        background: "rgba(255,248,230,0.55)",
        padding: "22px 22px 26px",
        marginBottom: 28,
      }}
    >
      <h3
        style={{
          fontSize: "1.05rem",
          fontWeight: 700,
          color: "#8a6d2a",
          margin: "0 0 6px",
        }}
      >
        Your contribution link
      </h3>
      <p
        style={{
          fontSize: "0.88rem",
          color: "#4a5d73",
          margin: "0 0 16px",
          lineHeight: 1.5,
        }}
      >
        Share this with anyone — in person, by text, however. When someone
        joins as a Founding Steward or gives through it, you&apos;re credited.
      </p>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          flexWrap: "wrap",
          marginBottom: 16,
        }}
      >
        <code
          style={{
            flex: "1 1 auto",
            minWidth: 0,
            padding: "10px 14px",
            borderRadius: 10,
            background: "rgba(255,255,255,0.6)",
            border: "1px solid rgba(138,109,42,0.2)",
            fontSize: "0.85rem",
            color: "#0d2a4a",
            overflow: "auto",
            whiteSpace: "nowrap",
          }}
        >
          {joinUrl}
        </code>
        <button
          type="button"
          onClick={handleCopy}
          style={{
            padding: "10px 18px",
            borderRadius: 999,
            border: "none",
            background: "#FFD86B",
            color: "#1a2a0e",
            fontWeight: 700,
            fontSize: "0.85rem",
            cursor: "pointer",
            whiteSpace: "nowrap",
          }}
        >
          {copied ? "Copied!" : "Copy"}
        </button>
        <button
          type="button"
          onClick={handleShare}
          style={{
            padding: "10px 18px",
            borderRadius: 999,
            border: "1px solid rgba(138,109,42,0.25)",
            background: "rgba(255,255,255,0.5)",
            color: "#8a6d2a",
            fontWeight: 700,
            fontSize: "0.85rem",
            cursor: "pointer",
            whiteSpace: "nowrap",
          }}
        >
          Share
        </button>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
        {qrDataUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={qrDataUrl}
            alt="QR code linking to your contribution page"
            style={{ width: 96, height: 96, borderRadius: 8, border: "1px solid rgba(138,109,42,0.2)" }}
          />
        ) : (
          <div style={{ width: 96, height: 96, borderRadius: 8, background: "rgba(138,109,42,0.08)" }} />
        )}
        <div>
          <p style={{ fontSize: "0.82rem", color: "#4a5d73", margin: "0 0 8px", lineHeight: 1.5 }}>
            Print it, show it, or let someone scan it right off your phone.
          </p>
          <button
            type="button"
            onClick={handleDownloadQr}
            disabled={!qrDataUrl}
            style={{
              padding: "8px 16px",
              borderRadius: 999,
              border: "1px solid rgba(138,109,42,0.25)",
              background: "rgba(255,255,255,0.5)",
              color: "#8a6d2a",
              fontWeight: 600,
              fontSize: "0.8rem",
              cursor: qrDataUrl ? "pointer" : "default",
              opacity: qrDataUrl ? 1 : 0.5,
            }}
          >
            Download QR code
          </button>
        </div>
      </div>
    </div>
  );
}
