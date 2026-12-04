"use client";

// Phase B illumination-layer feature flag (docs/SUSTAINABLE_GROWTH_ARCHITECTURE.md
// §4, §6 Phase B). Default is OFF — with the flag off, MapPageClient's
// existing mount-time behavior (auto-fetching the full state dataset via
// ensureStateLoaded) is completely unchanged, so production behavior is
// preserved until this is deliberately turned on.
//
// Flip to true locally (or override via NEXT_PUBLIC_ILLUMINATION_LAYER=1)
// to exercise the new /api/map/illumination pathway and withhold the
// automatic full-state fetch on mount — see useIlluminationLayer.ts and
// the gated call site in MapPageClient.tsx.
export const ILLUMINATION_LAYER_ENABLED =
  process.env.NEXT_PUBLIC_ILLUMINATION_LAYER === "1";

// The configurable initial region named in the architecture doc's §4.5
// ("Oregon to Pacific Northwest to national... Defer Near Me"). Not yet
// wired into any first-open camera logic — this constant exists so that
// decision has one place to live when that work happens, rather than a
// magic literal buried in a future diff.
export const DEFAULT_ILLUMINATION_REGION = "Oregon";
