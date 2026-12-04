"use client";

import { useCallback, useEffect, useRef, useState } from "react";

// Fetch hook for the Phase B illumination layer
// (docs/SUSTAINABLE_GROWTH_ARCHITECTURE.md §4.2). Not yet wired into
// MapClient's WebGL rendering — that remains a documented, outstanding
// browser-verification requirement (no reliable way to visually verify
// glow/halo/core rendering changes in this environment). This hook is
// the fetch/cancellation/debounce machinery the wiring would call into,
// built and ready so that follow-up work is additive rather than a
// redesign.
//
// Two things the architecture doc calls for are enforced here, not at
// the call site, so no future caller can accidentally skip them:
//   - settled-camera fetching: wait for camera movement to stop before
//     requesting, rather than firing on every intermediate pan/zoom frame.
//   - request cancellation: abort an in-flight request the moment a
//     newer viewport supersedes it, so slow responses for a viewport the
//     visitor has already panned away from never overwrite fresher data.

export interface IlluminationBbox {
  minLng: number;
  minLat: number;
  maxLng: number;
  maxLat: number;
}

export interface IlluminationCluster {
  cell_lng: number;
  cell_lat: number;
  cnt: number;
  dominant_category?: string | null;
}

export interface IlluminationPoint {
  id: string;
  lng: number;
  lat: number;
  category?: string | null;
}

export interface IlluminationResult {
  band: 0 | 1 | 2;
  fallbackFrom?: 2;
  clusters?: IlluminationCluster[];
  points?: IlluminationPoint[];
}

const SETTLE_DELAY_MS = 300;

export function useIlluminationLayer(enabled: boolean) {
  const [data, setData] = useState<IlluminationResult | null>(null);
  const [loading, setLoading] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const requestViewport = useCallback(
    (bbox: IlluminationBbox, zoomBand: 0 | 1 | 2) => {
      if (!enabled) return;

      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => {
        // A newer viewport supersedes whatever was still in flight.
        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;

        const params = new URLSearchParams({
          minLng: String(bbox.minLng),
          minLat: String(bbox.minLat),
          maxLng: String(bbox.maxLng),
          maxLat: String(bbox.maxLat),
          zoomBand: String(zoomBand),
        });

        setLoading(true);
        fetch(`/api/map/illumination?${params.toString()}`, { signal: controller.signal })
          .then((res) => res.json())
          .then((result: IlluminationResult) => {
            if (!controller.signal.aborted) setData(result);
          })
          .catch((err) => {
            if (err instanceof Error && err.name === "AbortError") return;
            // Swallow — a failed illumination fetch should never break
            // the rest of the map; the next settled viewport retries.
          })
          .finally(() => {
            if (!controller.signal.aborted) setLoading(false);
          });
      }, SETTLE_DELAY_MS);
    },
    [enabled]
  );

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      abortRef.current?.abort();
    };
  }, []);

  return { data, loading, requestViewport };
}
