import { NextRequest, NextResponse } from "next/server";
import { lookupLiveFlight } from "@/lib/flightsService";

export async function GET(request: NextRequest) {
  const rawFlight = request.nextUrl.searchParams.get("flight") ?? "";
  const forceRefresh = request.nextUrl.searchParams.get("refresh") === "1";

  const result = await lookupLiveFlight(rawFlight, forceRefresh);
  return NextResponse.json(result.body, { status: result.status });
}
