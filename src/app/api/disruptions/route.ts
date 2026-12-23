import { NextRequest, NextResponse } from "next/server";
import { fetchFaaDisruptions } from "@/lib/faaNas";

export async function GET(request: NextRequest) {
  const codesParam = request.nextUrl.searchParams.get("codes") ?? "";
  const codes = codesParam
    .split(",")
    .map((c) => c.trim().toUpperCase())
    .filter(Boolean)
    .slice(0, 12);

  if (codes.length === 0) {
    return NextResponse.json(
      { error: "Missing required query parameter: codes (comma-separated 3-letter IATA/FAA codes)." },
      { status: 400 }
    );
  }

  const result = await fetchFaaDisruptions(codes);
  return NextResponse.json({
    ...result,
    source: "FAA NAS Status (nasstatus.faa.gov)",
  });
}
