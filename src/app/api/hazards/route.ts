import { NextResponse } from "next/server";
import { fetchWithTimeout, safeReadJson, sanitizeErrorMessage } from "@/lib/http";
import type { AirspaceHazard } from "@/lib/types";

const MAX_HAZARDS = 60;

interface GeoJsonFeatureCollection {
  type?: string;
  features?: Array<{
    id?: string | number;
    properties?: Record<string, unknown>;
    geometry?: {
      type?: string;
      coordinates?: unknown;
    } | null;
  }>;
}

function toIsoTime(raw: unknown): string | undefined {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return new Date(raw * 1000).toISOString();
  }
  if (typeof raw === "string" && raw.trim()) {
    const parsed = new Date(raw);
    return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString();
  }
  return undefined;
}

function parseRing(rawRing: unknown): Array<[number, number]> | null {
  if (!Array.isArray(rawRing)) return null;
  const ring: Array<[number, number]> = [];
  for (const coord of rawRing) {
    if (!Array.isArray(coord) || coord.length < 2) continue;
    const lon = Number(coord[0]);
    const lat = Number(coord[1]);
    if (
      Number.isFinite(lon) &&
      Number.isFinite(lat) &&
      lon >= -180 &&
      lon <= 180 &&
      lat >= -90 &&
      lat <= 90
    ) {
      ring.push([lon, lat]);
    }
  }
  return ring.length >= 3 ? ring : null;
}

function extractPolygons(
  geometry?: { type?: string; coordinates?: unknown } | null
): Array<Array<[number, number]>> {
  if (!geometry?.coordinates || !Array.isArray(geometry.coordinates)) return [];

  const polygons: Array<Array<[number, number]>> = [];
  if (geometry.type === "Polygon") {
    const outer = parseRing(geometry.coordinates[0]);
    if (outer) polygons.push(outer);
  } else if (geometry.type === "MultiPolygon") {
    for (const poly of geometry.coordinates) {
      if (Array.isArray(poly)) {
        const outer = parseRing(poly[0]);
        if (outer) polygons.push(outer);
      }
    }
  }
  return polygons;
}

function parseNumberOrNull(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw)) return Math.round(raw);
  if (typeof raw === "string" && raw.trim()) {
    const n = Number(raw);
    if (Number.isFinite(n)) return Math.round(n);
  }
  return null;
}

export async function GET() {
  try {
    const res = await fetchWithTimeout(
      "https://aviationweather.gov/api/data/sigmet?format=geojson",
      {
        headers: { "User-Agent": "AeroFlight3D/1.0" },
        next: { revalidate: 300 },
      },
      7000
    );

    if (res.status === 204) {
      return NextResponse.json({
        hazards: [],
        source: "noaa-awc",
      });
    }

    if (!res.ok) {
      throw new Error(`NOAA SIGMET API returned HTTP ${res.status}`);
    }

    const payload = await safeReadJson<GeoJsonFeatureCollection>(res);
    const features = Array.isArray(payload?.features) ? payload.features : [];

    const hazards: AirspaceHazard[] = [];
    for (let i = 0; i < features.length; i++) {
      const f = features[i];
      const polygons = extractPolygons(f.geometry);
      if (polygons.length === 0) continue;

      const props = f.properties ?? {};
      const hazardLabel =
        (typeof props.hazard === "string" && props.hazard.trim()) ||
        (typeof props.airSigmetType === "string" && props.airSigmetType.trim()) ||
        "SIGMET";

      const rawText =
        (typeof props.rawSigmet === "string" && props.rawSigmet.trim()) ||
        (typeof props.rawAirSigmet === "string" && props.rawAirSigmet.trim()) ||
        (typeof props.rawText === "string" && props.rawText.trim()) ||
        hazardLabel;

      const severity =
        typeof props.severity === "string" && props.severity.trim()
          ? props.severity.trim()
          : undefined;
      const fir =
        (typeof props.firId === "string" && props.firId.trim()) ||
        (typeof props.firName === "string" && props.firName.trim()) ||
        undefined;

      hazards.push({
        id: String(f.id ?? props.id ?? `${hazardLabel}-${i}`),
        hazard: hazardLabel.toUpperCase(),
        severity,
        fir,
        minAltFt: parseNumberOrNull(props.base ?? props.altitudeLow1),
        maxAltFt: parseNumberOrNull(props.top ?? props.altitudeHi1),
        validFrom: toIsoTime(props.validTimeFrom),
        validTo: toIsoTime(props.validTimeTo),
        rawText,
        polygons,
      });

      if (hazards.length >= MAX_HAZARDS) break;
    }

    return NextResponse.json({
      hazards,
      source: "noaa-awc",
      attribution: "Source: NOAA National Weather Service, Aviation Weather Center (aviationweather.gov).",
    });
  } catch (error) {
    const message = sanitizeErrorMessage(
      error instanceof Error ? error.message : "Unknown SIGMET error"
    );
    return NextResponse.json(
      {
        hazards: [],
        warning: `NOAA SIGMET hazards unavailable (${message}).`,
      },
      { status: 200 }
    );
  }
}
