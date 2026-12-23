import { NextRequest, NextResponse } from "next/server";
import { lookupAirportsServer } from "@/lib/airportLookup";

const IATA_CODE_PATTERN = /^[A-Z]{3}$/;

export async function GET(request: NextRequest) {
  const rawCodes = request.nextUrl.searchParams.get("codes") ?? "";
  const codes = rawCodes
    .split(",")
    .map((c) => c.trim().toUpperCase())
    .filter(Boolean);

  if (codes.length === 0) {
    return NextResponse.json(
      { error: "Missing required query parameter: codes (comma-separated IATA codes)." },
      { status: 400 }
    );
  }

  if (codes.length > 20 || codes.some((c) => !IATA_CODE_PATTERN.test(c))) {
    return NextResponse.json(
      { error: "Invalid IATA codes. Provide up to 20 3-letter IATA airport codes." },
      { status: 400 }
    );
  }

  const airports = await lookupAirportsServer(codes);
  return NextResponse.json({ airports });
}
