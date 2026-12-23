import { lookupAirportServer } from "@/lib/airportLookup";
import {
  classifyAviationStackError,
  mapAviationStackToLeg,
  parseFlightQuery,
  selectBestFlightCandidate,
  type AviationStackFlightItem,
} from "@/lib/aviationStack";
import { fetchWithTimeout, safeReadJson, sanitizeErrorMessage } from "@/lib/http";
import type { FlightLeg } from "@/lib/types";

const CACHE_TTL_MS = 10 * 60_000; // 10 minutes to conserve free-tier quota
const REFRESH_COOLDOWN_MS = 60_000; // Avoid burning quota on rapid manual refreshes
const MAX_CACHE_ENTRIES = 200;

interface CacheEntry {
  leg: FlightLeg;
  fetchedAt: number;
  expiresAt: number;
}

export interface FlightLookupResult {
  status: number;
  body: {
    leg?: FlightLeg;
    source?: "aviationstack" | "aviationstack-cache" | "aviationstack-stale";
    cachedAt?: string;
    warning?: string;
    error?: string;
  };
}

interface AviationStackResponse {
  data?: AviationStackFlightItem[];
  error?: { code?: string; message?: string };
}

const flightCache = new Map<string, CacheEntry>();
const inflightRequests = new Map<string, Promise<FlightLookupResult>>();

export function resetFlightsCache(): void {
  flightCache.clear();
  inflightRequests.clear();
}

function pruneCache(nowMs: number): void {
  for (const [key, entry] of flightCache.entries()) {
    if (entry.expiresAt + 6 * 60 * 60_000 < nowMs) {
      flightCache.delete(key);
    }
  }
  while (flightCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = flightCache.keys().next().value;
    if (oldestKey === undefined) break;
    flightCache.delete(oldestKey);
  }
}

export async function lookupLiveFlight(
  rawFlight: string,
  forceRefresh = false
): Promise<FlightLookupResult> {
  const parsed = parseFlightQuery(rawFlight);
  if (!parsed) {
    return {
      status: 400,
      body: {
        error:
          "Invalid flight number. Provide an IATA code (e.g. BA117, U2801, AA1) or ICAO code (e.g. BAW117, EZY801).",
      },
    };
  }

  const cacheKey = `${parsed.param}:${parsed.value}`;
  const nowMs = Date.now();
  const cached = flightCache.get(cacheKey);

  if (cached) {
    const ageMs = nowMs - cached.fetchedAt;
    if (
      (!forceRefresh && cached.expiresAt > nowMs) ||
      (forceRefresh && ageMs < REFRESH_COOLDOWN_MS)
    ) {
      return {
        status: 200,
        body: {
          leg: cached.leg,
          source: "aviationstack-cache",
          cachedAt: new Date(cached.fetchedAt).toISOString(),
          ...(forceRefresh && ageMs < REFRESH_COOLDOWN_MS
            ? {
                warning: `Using cached live data from ${Math.max(
                  1,
                  Math.round(ageMs / 1000)
                )}s ago to protect API quota.`,
              }
            : {}),
        },
      };
    }
  }

  const apiKey = process.env.AVIATIONSTACK_API_KEY?.trim();
  if (!apiKey) {
    return {
      status: 503,
      body: {
        error:
          "AVIATIONSTACK_API_KEY is not configured on the server. Add it to Vercel Environment Variables (or .env.local) and redeploy.",
      },
    };
  }

  const existingInflight = inflightRequests.get(cacheKey);
  if (existingInflight) {
    return existingInflight;
  }

  const promise = fetchFlightFromAviationStack(
    parsed.param,
    parsed.value,
    cacheKey,
    apiKey,
    cached
  );
  inflightRequests.set(cacheKey, promise);

  try {
    return await promise;
  } finally {
    inflightRequests.delete(cacheKey);
  }
}

async function fetchFlightFromAviationStack(
  param: "flight_iata" | "flight_icao",
  value: string,
  cacheKey: string,
  apiKey: string,
  staleEntry?: CacheEntry
): Promise<FlightLookupResult> {
  const tryStaleFallback = (status: number, message: string): FlightLookupResult => {
    if (staleEntry) {
      return {
        status: 200,
        body: {
          leg: staleEntry.leg,
          source: "aviationstack-stale",
          cachedAt: new Date(staleEntry.fetchedAt).toISOString(),
          warning: `${message} Showing last fetched live data from ${new Date(
            staleEntry.fetchedAt
          ).toISOString()}.`,
        },
      };
    }
    return { status, body: { error: message } };
  };

  try {
    const url = `https://api.aviationstack.com/v1/flights?access_key=${encodeURIComponent(
      apiKey
    )}&${param}=${encodeURIComponent(value)}&limit=10`;

    const res = await fetchWithTimeout(
      url,
      {
        headers: { "User-Agent": "AeroFlight3D/1.0" },
        cache: "no-store",
      },
      8000
    );

    const payload = await safeReadJson<AviationStackResponse>(res);

    if (payload?.error) {
      const mapped = classifyAviationStackError(
        payload.error.code,
        payload.error.message ? sanitizeErrorMessage(payload.error.message) : undefined,
        res.status
      );
      if (mapped.status === 429 || mapped.status >= 500) {
        return tryStaleFallback(mapped.status, mapped.message);
      }
      return { status: mapped.status, body: { error: mapped.message } };
    }

    if (!res.ok) {
      const mapped = classifyAviationStackError(undefined, undefined, res.status);
      return tryStaleFallback(mapped.status, mapped.message);
    }

    if (!payload || !Array.isArray(payload.data)) {
      return tryStaleFallback(
        502,
        "AviationStack returned an unexpected non-JSON or empty response."
      );
    }

    if (payload.data.length === 0) {
      const hint =
        param === "flight_iata"
          ? " Verify the 2-letter airline code (e.g. U2 for easyJet, FR for Ryanair, BA for British Airways)."
          : " Try the passenger IATA code (e.g. U2801 instead of EZY801).";
      return {
        status: 404,
        body: { error: `No active or scheduled flight found for ${value}.${hint}` },
      };
    }

    const best = selectBestFlightCandidate(payload.data);
    if (!best) {
      return {
        status: 422,
        body: {
          error: `Found ${payload.data.length} record(s) for ${value}, but none contained both airport codes and schedule times.`,
        },
      };
    }

    const originCode = best.departure?.iata?.trim().toUpperCase() ?? "";
    const destCode = best.arrival?.iata?.trim().toUpperCase() ?? "";
    const [originAirport, destinationAirport] = await Promise.all([
      lookupAirportServer(originCode),
      lookupAirportServer(destCode),
    ]);

    const nowMs = Date.now();
    const leg = mapAviationStackToLeg(best, {
      nowMs,
      originAirport,
      destinationAirport,
    });

    if (!leg) {
      return {
        status: 422,
        body: {
          error: `Flight ${value} is missing valid origin/destination codes or departure/arrival timestamps.`,
        },
      };
    }

    flightCache.set(cacheKey, {
      leg,
      fetchedAt: nowMs,
      expiresAt: nowMs + CACHE_TTL_MS,
    });
    pruneCache(nowMs);

    const warnings: string[] = [];
    if (!originAirport || !destinationAirport) {
      const missing = [
        !originAirport ? originCode : null,
        !destinationAirport ? destCode : null,
      ].filter(Boolean);
      warnings.push(
        `Coordinates unavailable for ${missing.join(", ")}; 3D route arc cannot be drawn for this leg.`
      );
    }
    if (leg.status === "in_flight" && !leg.livePosition) {
      warnings.push(
        "AviationStack returned no live GPS position for this flight yet; showing schedule-based progress."
      );
    }

    return {
      status: 200,
      body: {
        leg,
        source: "aviationstack",
        cachedAt: new Date(nowMs).toISOString(),
        ...(warnings.length > 0 ? { warning: warnings.join(" ") } : {}),
      },
    };
  } catch (error) {
    const rawMsg = error instanceof Error ? error.message : "Unknown AviationStack error";
    const safeMsg = sanitizeErrorMessage(rawMsg);
    return tryStaleFallback(502, `Failed to fetch live flight data (${safeMsg}).`);
  }
}
