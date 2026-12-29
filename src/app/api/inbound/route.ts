import { NextRequest, NextResponse } from "next/server";
import { checkInboundAircraft } from "@/lib/inboundAircraft";

const IATA_PATTERN = /^[A-Z]{3}$/;

export async function GET(request: NextRequest) {
  const origin = (request.nextUrl.searchParams.get("origin") ?? "").trim().toUpperCase();
  if (!IATA_PATTERN.test(origin)) {
    return NextResponse.json(
      { error: "Provide a valid 3-letter origin airport IATA code." },
      { status: 400 }
    );
  }

  const reg = request.nextUrl.searchParams.get("reg");
  const hex = request.nextUrl.searchParams.get("hex");
  const callsign = request.nextUrl.searchParams.get("callsign");

  const status = await checkInboundAircraft({
    originIata: origin,
    allowAirLabs: request.nextUrl.searchParams.get("automatic") !== "1",
    registration: reg,
    hex,
    scheduledCallsign: callsign,
  });

  return NextResponse.json({ inbound: status });
}
