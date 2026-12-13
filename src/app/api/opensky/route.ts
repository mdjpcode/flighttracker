import { NextRequest, NextResponse } from "next/server";
import type { LiveAircraft } from "@/lib/types";

const METERS_TO_FEET = 3.28084;
const MPS_TO_KNOTS = 1.94384;
const MPS_TO_FPM = 196.8504;

function parseBoundedNumber(
  raw: string | null,
  fallback: number,
  min: number,
  max: number
): number | null {
  if (raw === null || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min || value > max) {
    return null;
  }
  return value;
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;

  // Default bounding box covers UK / Western Europe / North Atlantic gateway
  const lamin = parseBoundedNumber(params.get("lamin"), 35, -90, 90);
  const lamax = parseBoundedNumber(params.get("lamax"), 58, -90, 90);
  const lomin = parseBoundedNumber(params.get("lomin"), -15, -180, 180);
  const lomax = parseBoundedNumber(params.get("lomax"), 15, -180, 180);

  if (
    lamin === null ||
    lamax === null ||
    lomin === null ||
    lomax === null ||
    lamin >= lamax ||
    lomin >= lomax
  ) {
    return NextResponse.json(
      { error: "Invalid bounding box parameters (lamin, lamax, lomin, lomax)." },
      { status: 400 }
    );
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);

    const url = `https://opensky-network.org/api/states/all?lamin=${lamin}&lomin=${lomin}&lamax=${lamax}&lomax=${lomax}`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "AeroFlight3D/1.0" },
      cache: "no-store",
    });
    clearTimeout(timeout);

    if (!res.ok) {
      throw new Error(`OpenSky returned HTTP ${res.status}`);
    }

    const data = (await res.json()) as { states?: unknown[][] | null };
    const rawStates = Array.isArray(data.states) ? data.states : [];

    const aircraft: LiveAircraft[] = [];
    for (const s of rawStates) {
      const lon = typeof s[5] === "number" ? s[5] : null;
      const lat = typeof s[6] === "number" ? s[6] : null;
      if (lat === null || lon === null) continue;

      const baroAltM = typeof s[7] === "number" ? s[7] : 0;
      const onGround = Boolean(s[8]);
      const velocityMps = typeof s[9] === "number" ? s[9] : 0;
      const heading = typeof s[10] === "number" ? s[10] : 0;
      const vertRateMps = typeof s[11] === "number" ? s[11] : 0;
      const callsign = typeof s[1] === "string" ? s[1].trim() : "";

      if (onGround && velocityMps < 15) continue;

      aircraft.push({
        icao24: String(s[0] ?? ""),
        callsign: callsign || String(s[0] ?? "UNKNOWN").toUpperCase(),
        originCountry: String(s[2] ?? "Unknown"),
        lat,
        lon,
        altitudeFt: Math.max(0, Math.round(baroAltM * METERS_TO_FEET)),
        groundSpeedKts: Math.max(0, Math.round(velocityMps * MPS_TO_KNOTS)),
        headingDeg: Math.round(heading),
        verticalRateFpm: Math.round(vertRateMps * MPS_TO_FPM),
        onGround,
      });

      if (aircraft.length >= 80) break;
    }

    return NextResponse.json({
      aircraft,
      source: "opensky",
      fetchedAt: new Date().toISOString(),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown OpenSky error";
    return NextResponse.json({
      aircraft: [],
      source: "unavailable",
      warning: `OpenSky live ADS-B feed temporarily unavailable (${message}).`,
    });
  }
}
