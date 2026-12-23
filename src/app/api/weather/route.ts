import { NextRequest, NextResponse } from "next/server";
import { AIRPORTS } from "@/lib/airports";
import { fetchWithTimeout, safeReadJson, sanitizeErrorMessage } from "@/lib/http";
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
    const noaaUrl = `https://aviationweather.gov/api/data/metar?ids=${encodeURIComponent(
      uniqueIds.join(",")
    )}&format=json`;

    const res = await fetchWithTimeout(
      noaaUrl,
      {
        headers: { "User-Agent": "AeroFlight3D/1.0" },
        next: { revalidate: 180 },
      },
      6000
    );

    if (res.status === 204) {
      return NextResponse.json({ weather: [] });
    }

    if (!res.ok) {
      throw new Error(`NOAA METAR API returned HTTP ${res.status}`);
    }

    const payload = await safeReadJson<unknown>(res);
    const items = Array.isArray(payload) ? (payload as NoaaMetarItem[]) : [];

    const weather: AirportWeather[] = [];
    for (const item of items) {
      if (!item.icaoId) continue;
      const icao = item.icaoId.toUpperCase();
      weather.push({
        icao,
        iata: icaoToIata.get(icao),
        rawMetar: item.rawOb ?? `${icao} METAR`,
        tempC:
          typeof item.temp === "number" && Number.isFinite(item.temp)
            ? Math.round(item.temp)
            : null,
        windDirDeg:
          typeof item.wdir === "number" && Number.isFinite(item.wdir)
            ? item.wdir
            : null,
        windSpeedKts:
          typeof item.wspd === "number" && Number.isFinite(item.wspd)
            ? item.wspd
            : null,
        windGustKts:
          typeof item.wgst === "number" && Number.isFinite(item.wgst)
            ? item.wgst
            : null,
        visibilitySm: item.visib !== undefined ? String(item.visib) : null,
        flightCategory: normalizeFlightCategory(item.fltCat),
        condition: describeCondition(item),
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
        error: `Live NOAA METAR unavailable (${message}).`,
      },
      { status: 502 }
    );
  }
}
