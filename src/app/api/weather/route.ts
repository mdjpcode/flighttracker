import { NextRequest, NextResponse } from "next/server";
import { AIRPORTS } from "@/lib/airports";
import { fetchWithTimeout, safeReadJson, sanitizeErrorMessage } from "@/lib/http";
import type { AirportWeather } from "@/lib/types";
import {
  buildWeatherWarning,
  describePlainWeather,
  ktsToMph,
  normalizeFlightCategory,
} from "@/lib/weatherFormat";

const ICAO_PATTERN = /^[A-Z0-9]{4}$/;

interface NoaaMetarItem {
  icaoId?: string;
  temp?: number;
  wdir?: number | string;
  wspd?: number;
  wgst?: number;
  visib?: number | string;
  fltCat?: string;
  wxString?: string;
  cover?: string;
  reportTime?: string;
}

export async function GET(request: NextRequest) {
  const idsParam = request.nextUrl.searchParams.get("ids") ?? "";
  const requestedIds = idsParam
    .split(",")
    .map((id) => id.trim().toUpperCase())
    .filter(Boolean);

  if (requestedIds.length === 0) {
    return NextResponse.json(
      { error: "Missing required query parameter: ids (comma-separated ICAO codes)" },
      { status: 400 }
    );
  }

  if (requestedIds.length > 10 || requestedIds.some((id) => !ICAO_PATTERN.test(id))) {
    return NextResponse.json(
      { error: "Invalid ICAO codes. Provide up to 10 valid 4-character ICAO identifiers." },
      { status: 400 }
    );
  }

  const uniqueIds = Array.from(new Set(requestedIds));
  const icaoToIata = new Map(
    Object.values(AIRPORTS).map((airport) => [airport.icao, airport.iata])
  );

  try {
    const encodedIds = encodeURIComponent(uniqueIds.join(","));
    const metarUrl = `https://aviationweather.gov/api/data/metar?ids=${encodedIds}&format=json`;

    const metarRes = await fetchWithTimeout(
      metarUrl,
      {
        headers: { "User-Agent": "ManPlqFlightTracker/1.0" },
        next: { revalidate: 180 },
      },
      6000
    );

    if (metarRes.status === 204) {
      return NextResponse.json({ weather: [] });
    }

    if (!metarRes.ok) {
      throw new Error(`Weather API returned HTTP ${metarRes.status}`);
    }

    const payload = await safeReadJson<unknown>(metarRes);
    const items = Array.isArray(payload) ? (payload as NoaaMetarItem[]) : [];

    const weather: AirportWeather[] = [];
    for (const item of items) {
      if (!item.icaoId) continue;
      const icao = item.icaoId.toUpperCase();
      const windSpeedKts =
        typeof item.wspd === "number" && Number.isFinite(item.wspd)
          ? item.wspd
          : null;
      const windGustKts =
        typeof item.wgst === "number" && Number.isFinite(item.wgst)
          ? item.wgst
          : null;
      const windSpeedMph = ktsToMph(windSpeedKts);
      const windGustMph = ktsToMph(windGustKts);
      const flightCategory = normalizeFlightCategory(item.fltCat);
      const condition = describePlainWeather(item.wxString, item.cover);
      const { isPoorWeather, weatherWarning } = buildWeatherWarning(
        flightCategory,
        condition,
        windSpeedMph,
        windGustMph
      );

      weather.push({
        icao,
        iata: icaoToIata.get(icao),
        tempC:
          typeof item.temp === "number" && Number.isFinite(item.temp)
            ? Math.round(item.temp)
            : null,
        windDirDeg:
          typeof item.wdir === "number" && Number.isFinite(item.wdir)
            ? Math.round(((item.wdir % 360) + 360) % 360)
            : null,
        windSpeedKts,
        windGustKts,
        windSpeedMph,
        windGustMph,
        visibilitySm: item.visib !== undefined ? String(item.visib) : null,
        flightCategory,
        condition,
        isPoorWeather,
        ...(weatherWarning ? { weatherWarning } : {}),
        observedAt: item.reportTime ?? new Date().toISOString(),
        source: "noaa",
      });
    }

    return NextResponse.json({ weather });
  } catch (error) {
    const message = sanitizeErrorMessage(
      error instanceof Error ? error.message : "Unknown weather error"
    );
    return NextResponse.json(
      {
        weather: [],
        error: `Live weather unavailable (${message}).`,
      },
      { status: 502 }
    );
  }
}
