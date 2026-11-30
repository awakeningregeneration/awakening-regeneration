import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/app/lib/supabaseAdmin";
import { findDuplicateLocations } from "@/app/lib/duplicateCheck";

// address is optional for backward compatibility with existing callers
// (the public /submit form, single-listing seeder placement) that only
// ever checked name+city. When present, it sharpens the match so two
// genuinely separate locations in the same city aren't flagged against
// each other — see app/lib/duplicateCheck.ts.
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const name = searchParams.get("name")?.trim() ?? "";
  const city = searchParams.get("city")?.trim() ?? "";
  const address = searchParams.get("address")?.trim() ?? "";

  if (name.length < 2 || city.length < 2) {
    return NextResponse.json({ matched: null });
  }

  const matches = await findDuplicateLocations(supabaseAdmin, name, [
    { city, address: address || undefined },
  ]);

  if (matches.length === 0) {
    return NextResponse.json({ matched: null });
  }

  const match = matches[0];
  return NextResponse.json({
    matched: {
      id: match.listingId,
      title: match.listingTitle,
      city: match.matchedCity,
      // state/county are the matched listing's own — used by callers
      // (e.g. editUrlWithReturn in SubmitPageClient/PlacePageClient) to
      // build a map deep-link back to this listing's pin.
      state: match.listingState,
      county: match.listingCounty,
      address: match.matchedAddress,
      matchType: match.matchType,
    },
  });
}
