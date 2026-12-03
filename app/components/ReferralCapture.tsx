"use client";

import { Suspense, useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { captureReferralCode } from "@/app/lib/referralAttribution";

/**
 * Mounted once in the root layout so a `?ref=` param is captured
 * durably no matter which page someone first lands on — the map, a
 * Founding Steward page, Bridge the Commons, anywhere. See
 * app/lib/referralAttribution.ts for the capture/resolve logic.
 *
 * Wrapped in its own Suspense boundary so reading the search params
 * here doesn't force the rest of the app out of static rendering.
 */
function ReferralCaptureInner() {
  const searchParams = useSearchParams();
  const ref = searchParams.get("ref");

  useEffect(() => {
    captureReferralCode(ref);
  }, [ref]);

  return null;
}

export default function ReferralCapture() {
  return (
    <Suspense fallback={null}>
      <ReferralCaptureInner />
    </Suspense>
  );
}
