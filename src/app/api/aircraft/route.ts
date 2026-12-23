import { NextRequest, NextResponse } from "next/server";
import { lookupAircraftEnrichment } from "@/lib/aircraftEnrichment";

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const hex = params.get("hex");
  const reg = params.get("reg");
  const callsign = params.get("callsign");

  const enrichment = await lookupAircraftEnrichment({ hex, reg, callsign });
  if (!enrichment) {
    return NextResponse.json(
      { error: "Provide at least one valid identifier: hex (ICAO24), reg (tail), or callsign." },
      { status: 400 }
    );
  }

  return NextResponse.json({
    enrichment,
    attribution: {
      photos: "Planespotters.net (credit photographer & link required)",
      metadata: "adsbdb.com",
    },
  });
}
