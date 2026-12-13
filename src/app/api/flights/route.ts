import { NextRequest, NextResponse } from "next/server";
import {
  mapAviationStackToLeg,
  normalizeFlightIata,
  type AviationStackFlightItem,
} from "@/lib/aviationStack";
import type { FlightLeg } from "@/lib/types";

const CACHE_TTL_MS = 10 * 60_000; // 10 minutes to conserve free-tier quota
const flightCache = new Map<string, { leg: FlightLeg; expiresAt: number }>();

export async function GET(request: NextRequest) {
  const rawFlight = request.nextUrl.searchParams.get("flight") ?? "";
  const flightIata = normalizeFlightIata(rawFlight);

  if (!flightIata) {
    return NextResponse.json(
      {
        error:
          "Invalid flight number. Provide an IATA flight code such as BA117, AA1, or EK2.",
      },
      { status: 400 }
    );
  }

  const cached = flightCache.get(flightIata);
  if (cached && cached.expiresAt > Date.now()) {
    return NextResponse.json({
      leg: cached.leg,
      source: "aviationstack-cache",
    });
  }

  const apiKey = process.env.AVIATIONSTACK_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json(
      {
        error:
          "AVIATIONSTACK_API_KEY is not configured. Add it to your environment variables (e.g., Vercel or .env.local) to enable live flight lookups.",
      },
      { status: 503 }
    );
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);

    const url = `https://api.aviationstack.com/v1/flights?access_key=${encodeURIComponent(
      apiKey
    )}&flight_iata=${encodeURIComponent(flightIata)}&limit=1`;

    const res = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "AeroFlight3D/1.0" },
      cache: "no-store",
    });
    clearTimeout(timeout);

    if (!res.ok) {
      throw new Error(`AviationStack returned HTTP ${res.status}`);
    }

    const payload = (await res.json()) as {
      data?: AviationStackFlightItem[];
      error?: { code?: string; message?: string };
    };

    if (payload.error) {
      return NextResponse.json(
        {
          error:
            payload.error.message ||
            `AviationStack API error (${payload.error.code ?? "unknown"}).`,
        },
        { status: 502 }
      );
    }

    const first = Array.isArray(payload.data) ? payload.data[0] : undefined;
    if (!first) {
      return NextResponse.json(
        { error: `No active or scheduled flight found for ${flightIata}.` },
        { status: 404 }
      );
    }

    const leg = mapAviationStackToLeg(first);
    if (!leg) {
      return NextResponse.json(
        { error: `Flight ${flightIata} is missing origin or destination airport codes.` },
        { status: 422 }
      );
    }

    flightCache.set(flightIata, { leg, expiresAt: Date.now() + CACHE_TTL_MS });

    return NextResponse.json({
      leg,
      source: "aviationstack",
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown AviationStack error";
    return NextResponse.json(
      { error: `Failed to fetch live flight data (${message}).` },
      { status: 502 }
    );
  }
}
