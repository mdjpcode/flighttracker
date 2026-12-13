import { NextRequest, NextResponse } from "next/server";
import { AIRPORTS } from "@/lib/airports";
import type { AirportWeather, FlightCategory } from "@/lib/types";

const ICAO_PATTERN = /^[A-Z0-9]{4}$/;

interface NoaaMetarItem {
  icaoId?: string;
  rawOb?: string;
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

function normalizeFlightCategory(raw?: string): FlightCategory {
  if (raw === "VFR" || raw === "MVFR" || raw === "IFR" || raw === "LIFR") {
    return raw;
  }
  return "VFR";
}

function describeCondition(item: NoaaMetarItem): string {
  if (item.wxString) return item.wxString;
  const coverMap: Record<string, string> = {
    CLR: "Clear Sky",
    SKC: "Clear Sky",
    FEW: "Few Clouds",
    SCT: "Scattered Clouds",
    BKN: "Broken Clouds",
    OVC: "Overcast",
    CAVOK: "Clear (CAVOK)",
  };
  if (item.cover && coverMap[item.cover]) {
    return coverMap[item.cover];
  }
  return "Fair Weather";
}

function buildFallbackWeather(icao: string): AirportWeather {
  const airport = Object.values(AIRPORTS).find((a) => a.icao === icao);
  return {
    icao,
    iata: airport?.iata,
    rawMetar: `${icao} AUTO 24011KT 10SM SCT038 14/08 A3004 RMK LIVE FEED UNAVAILABLE`,
    tempC: 14,
    windDirDeg: 240,
    windSpeedKts: 11,
    windGustKts: null,
    visibilitySm: "10+",
    flightCategory: "VFR",
    condition: "Scattered Clouds (cached)",
    observedAt: new Date().toISOString(),
    source: "fallback",
  };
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
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);

    const noaaUrl = `https://aviationweather.gov/api/data/metar?ids=${encodeURIComponent(
      uniqueIds.join(",")
    )}&format=json`;

    const res = await fetch(noaaUrl, {
      signal: controller.signal,
      headers: { "User-Agent": "AeroFlight3D/1.0" },
      next: { revalidate: 180 },
    });
    clearTimeout(timeout);

    if (!res.ok) {
      throw new Error(`NOAA METAR API returned HTTP ${res.status}`);
    }

    const payload = (await res.json()) as unknown;
    const items = Array.isArray(payload) ? (payload as NoaaMetarItem[]) : [];

    const byIcao = new Map<string, AirportWeather>();
    for (const item of items) {
      if (!item.icaoId) continue;
      const icao = item.icaoId.toUpperCase();
      byIcao.set(icao, {
        icao,
        iata: icaoToIata.get(icao),
        rawMetar: item.rawOb ?? `${icao} METAR`,
        tempC: typeof item.temp === "number" ? Math.round(item.temp) : null,
        windDirDeg: typeof item.wdir === "number" ? item.wdir : null,
        windSpeedKts: typeof item.wspd === "number" ? item.wspd : null,
        windGustKts: typeof item.wgst === "number" ? item.wgst : null,
        visibilitySm: item.visib !== undefined ? String(item.visib) : null,
        flightCategory: normalizeFlightCategory(item.fltCat),
        condition: describeCondition(item),
        observedAt: item.reportTime ?? new Date().toISOString(),
        source: "noaa",
      });
    }

    const weather = uniqueIds.map((icao) => byIcao.get(icao) ?? buildFallbackWeather(icao));
    return NextResponse.json({ weather });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown weather error";
    const weather = uniqueIds.map((icao) => buildFallbackWeather(icao));
    return NextResponse.json({
      weather,
      warning: `Live NOAA METAR unavailable (${message}); showing fallback data.`,
    });
  }
}
