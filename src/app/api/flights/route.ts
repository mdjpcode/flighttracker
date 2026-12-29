import { NextRequest, NextResponse } from "next/server";
import { lookupLiveFlight } from "@/lib/flightsService";

export async function GET(request: NextRequest) {
  const rawFlight = request.nextUrl.searchParams.get("flight") ?? "";
  const refresh = request.nextUrl.searchParams.get("refresh");
  const rawDate = request.nextUrl.searchParams.get("date");

  const result = await lookupLiveFlight(rawFlight, refresh === "1", rawDate, refresh === "auto");
  return NextResponse.json(result.body, { status: result.status });
}
