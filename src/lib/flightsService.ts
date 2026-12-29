import { fetchAdsbLolPosition, resetAdsbLolCache } from "@/lib/adsbLol";
import { lookupAirportServer } from "@/lib/airportLookup";
import {
  classifyAviationStackError,
  collectAvailableFlightDates,
  mapAviationStackToLeg,
  normalizeFlightDate,
  parseFlightQuery,
  selectBestFlightCandidate,
  type AviationStackFlightItem,
} from "@/lib/aviationStack";
import { fetchWithTimeout, safeReadJson, sanitizeErrorMessage } from "@/lib/http";
import type { FlightDataSource, FlightLeg } from "@/lib/types";

const CACHE_TTL_MS = 10 * 60_000; // 10 minutes to conserve free-tier quota
const REFRESH_COOLDOWN_MS = 60_000; // Avoid burning schedule quota on rapid manual refreshes
const MAX_CACHE_ENTRIES = 200;

interface CacheEntry {
  leg: FlightLeg;
  provider: FlightDataSource;
  fetchedAt: number;
  expiresAt: number;
}

export type FlightLookupSource =
  | "aviationstack"
  | "aviationstack-cache"
  | "aviationstack-stale";

export interface FlightLookupResult {
  status: number;
  body: {
    leg?: FlightLeg;
    source?: FlightLookupSource;
    livePositionSource?: "aviationstack" | "adsb.lol";
    cachedAt?: string;
    warning?: string;
    error?: string;
  };
}

interface AviationStackResponse {
  data?: AviationStackFlightItem[];
  error?: { code?: string; message?: string };
}

// Like the schedule cache, rate-limit state belongs to this warm server instance.
const retryAfter = new Map<FlightDataSource, number>();

const flightCache = new Map<string, CacheEntry>();
const recentMisses = new Map<string, { expiresAt: number; result: FlightLookupResult }>();
const inflightRequests = new Map<string, Promise<FlightLookupResult>>();

export function resetFlightsCache(): void {
  retryAfter.clear();
  recentMisses.clear();
  flightCache.clear();
  inflightRequests.clear();
  resetAdsbLolCache();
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

async function enrichLegWithAdsbLol(leg: FlightLeg): Promise<{ leg: FlightLeg; enriched: boolean }> {
  if (leg.status !== "in_flight") {
    return { leg, enriched: false };
  }
  // Keep AviationStack live positions if they are already present and fresh (< 2 min)
  if (leg.livePosition && leg.livePosition.source !== "adsb.lol") {
    const ageMs = Date.now() - new Date(leg.livePosition.updatedAtUtc).getTime();
    if (Number.isFinite(ageMs) && ageMs < 2 * 60_000) {
      return { leg, enriched: false };
    }
  }

  const adsb = await fetchAdsbLolPosition({
    callsign: leg.callsign,
    registration: leg.registration,
  });
  if (!adsb) {
    return { leg, enriched: false };
  }

  return {
    enriched: true,
    leg: {
      ...leg,
      icao24: leg.icao24 ?? adsb.icao24,
      registration:
        leg.registration === "N/A" && adsb.registration
          ? adsb.registration
          : leg.registration,
      aircraft:
        leg.aircraft === "Commercial Aircraft" && adsb.aircraftType
          ? adsb.aircraftType
          : leg.aircraft,
      cruiseAltitudeFt: adsb.livePosition.altitudeFt || leg.cruiseAltitudeFt,
      cruiseSpeedKts: adsb.livePosition.groundSpeedKts || leg.cruiseSpeedKts,
      livePosition: adsb.livePosition,
    },
  };
}

export async function lookupLiveFlight(
  rawFlight: string,
  forceRefresh = false,
  rawDate?: string | null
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

  let targetDate: string | undefined;
  if (rawDate !== undefined && rawDate !== null && rawDate.trim() !== "") {
    const normalized = normalizeFlightDate(rawDate);
    if (!normalized) {
      return {
        status: 400,
        body: {
          error: "Invalid travel date. Use YYYY-MM-DD format (e.g. 2026-12-26).",
        },
      };
    }
    targetDate = normalized;
  }

  const cacheKey = `${parsed.param}:${parsed.value}:${targetDate ?? "auto"}`;
  const nowMs = Date.now();
  pruneCache(nowMs);
  const cached = flightCache.get(cacheKey);

  if (cached) {
    const ageMs = nowMs - cached.fetchedAt;
    if (
      (!forceRefresh && cached.expiresAt > nowMs) ||
      (forceRefresh && ageMs < REFRESH_COOLDOWN_MS)
    ) {
      let leg = cached.leg;
      let warning: string | undefined;
      let adsbUpdated = false;

      if (leg.status === "in_flight") {
        const result = await enrichLegWithAdsbLol(leg);
        leg = result.leg;
        adsbUpdated = result.enriched;
        if (adsbUpdated) {
          flightCache.set(cacheKey, { ...cached, leg });
        }
      }

      if (forceRefresh && ageMs < REFRESH_COOLDOWN_MS) {
        warning = adsbUpdated
          ? `Schedule cached (${Math.max(1, Math.round(ageMs / 1000))}s old); live GPS refreshed from ADSB.lol.`
          : `Using cached live data from ${Math.max(1, Math.round(ageMs / 1000))}s ago to protect API quota.`;
      }

      return {
        status: 200,
        body: {
          leg,
          source: `${cached.provider}-cache`,
          ...(leg.livePosition?.source ? { livePositionSource: leg.livePosition.source } : {}),
          cachedAt: new Date(cached.fetchedAt).toISOString(),
          ...(warning ? { warning } : {}),
        },
      };
    }
  }

  const aviationStackKey = process.env.AVIATIONSTACK_API_KEY?.trim();
  if (!aviationStackKey) {
    return {
      status: 503,
      body: {
        error:
          "Live schedules require AVIATIONSTACK_API_KEY. You can enter your ticket times manually.",
      },
    };
  }

  const miss = recentMisses.get(cacheKey);
  if (miss && miss.expiresAt > nowMs) return miss.result;
  recentMisses.delete(cacheKey);

  const existingInflight = inflightRequests.get(cacheKey);
  if (existingInflight) {
    return existingInflight;
  }

  const promise = resolveFlightAcrossProviders({
    param: parsed.param,
    value: parsed.value,
    targetDate,
    cacheKey,
    aviationStackKey,
    staleEntry: cached,
  });
  inflightRequests.set(cacheKey, promise);

  try {
    const result = await promise;
    if (targetDate && result.status === 404) {
      // A manual tap just after an automatic miss should not spend quota again.
      if (recentMisses.size >= MAX_CACHE_ENTRIES) {
        const oldest = recentMisses.keys().next().value;
        if (oldest !== undefined) recentMisses.delete(oldest);
      }
      recentMisses.set(cacheKey, { expiresAt: Date.now() + REFRESH_COOLDOWN_MS, result });
    }
    return result;
  } finally {
    inflightRequests.delete(cacheKey);
  }
}

async function resolveFlightAcrossProviders(args: {
  param: "flight_iata" | "flight_icao";
  value: string;
  targetDate?: string;
  cacheKey: string;
  aviationStackKey: string;
  staleEntry?: CacheEntry;
}): Promise<FlightLookupResult> {
  const { param, value, targetDate, cacheKey, aviationStackKey, staleEntry } = args;

  const tryStaleFallback = (status: number, message: string): FlightLookupResult => {
    if (staleEntry && Date.now() - staleEntry.fetchedAt < 6 * 60 * 60_000) {
      return {
        status: 200,
        body: {
          leg: staleEntry.leg,
          source: `${staleEntry.provider}-stale`,
          ...(staleEntry.leg.livePosition?.source
            ? { livePositionSource: staleEntry.leg.livePosition.source }
            : {}),
          cachedAt: new Date(staleEntry.fetchedAt).toISOString(),
          warning: `${message} Showing last fetched live data from ${new Date(
            staleEntry.fetchedAt
          ).toISOString()}.`,
        },
      };
    }
    return { status, body: { error: message } };
  };

  if (Date.now() < (retryAfter.get("aviationstack") ?? 0)) {
    return tryStaleFallback(429, "AviationStack is rate limited. Enter ticket times manually or try later.");
  }
  const result = await fetchFromAviationStack(param, value, aviationStackKey, targetDate);
  if (result.ok) {
    return finalizeSuccess(cacheKey, "aviationstack", result.leg, result.warnings);
  }
  if (result.status === 429) {
    const cooldown = result.monthlyLimit ? 6 * 60 * 60_000 : 60_000;
    retryAfter.set("aviationstack", Date.now() + cooldown);
  }
  if (result.status === 429 || result.status >= 500) {
    return tryStaleFallback(result.status, result.message);
  }
  return { status: result.status, body: { error: result.message } };
}

async function finalizeSuccess(
  cacheKey: string,
  provider: FlightDataSource,
  initialLeg: FlightLeg,
  initialWarnings: string[]
): Promise<FlightLookupResult> {
  const { leg, enriched } = await enrichLegWithAdsbLol(initialLeg);
  const nowMs = Date.now();

  flightCache.set(cacheKey, {
    leg,
    provider,
    fetchedAt: nowMs,
    expiresAt: nowMs + CACHE_TTL_MS,
  });
  pruneCache(nowMs);

  const warnings = [...initialWarnings];
  if (leg.status === "in_flight" && !leg.livePosition) {
    warnings.push(
      `No live GPS position from AviationStack or ADSB.lol yet; showing schedule-based progress.`
    );
  } else if (enriched) {
    warnings.push("Live 3D position enriched via ADSB.lol (ODbL 1.0).");
  }

  return {
    status: 200,
    body: {
      leg,
      source: provider,
      ...(leg.livePosition?.source ? { livePositionSource: leg.livePosition.source } : {}),
      cachedAt: new Date(nowMs).toISOString(),
      ...(warnings.length > 0 ? { warning: warnings.join(" ") } : {}),
    },
  };
}

type ProviderResult =
  | { ok: true; leg: FlightLeg; warnings: string[] }
  | { ok: false; status: number; message: string; monthlyLimit?: boolean };

async function fetchFromAviationStack(
  param: "flight_iata" | "flight_icao",
  value: string,
  apiKey: string,
  targetDate?: string
): Promise<ProviderResult> {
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
      return {
        ok: false, ...mapped,
        monthlyLimit: payload.error.code?.toLowerCase() === "usage_limit_reached",
      };
    }

    if (!res.ok) {
      const mapped = classifyAviationStackError(undefined, undefined, res.status);
      return { ok: false, status: mapped.status, message: mapped.message };
    }

    if (!payload || !Array.isArray(payload.data)) {
      return {
        ok: false,
        status: 502,
        message: "AviationStack returned an unexpected non-JSON or empty response.",
      };
    }

    if (payload.data.length === 0) {
      const hint =
        param === "flight_iata"
          ? " Verify the 2-letter airline code (e.g. U2 for easyJet, FR for Ryanair, BA for British Airways)."
          : " Try the passenger IATA code (e.g. U2801 instead of EZY801).";
      return {
        ok: false,
        status: 404,
        message: `No active or scheduled flight found for ${value}.${hint}`,
      };
    }

    const nowMs = Date.now();
    const best = selectBestFlightCandidate(payload.data, nowMs, targetDate);
    if (!best) {
      if (targetDate) {
        const availableDates = collectAvailableFlightDates(payload.data);
        const datesNote =
          availableDates.length > 0
            ? ` Available live dates: ${availableDates.join(", ")}.`
            : "";
        return {
          ok: false,
          status: 404,
          message: `No live record for ${value} on ${targetDate}.${datesNote} Live feeds usually cover 24–48 hours around today; enter times manually for earlier or later dates.`,
        };
      }
      return {
        ok: false,
        status: 422,
        message: `Found ${payload.data.length} record(s) for ${value}, but none contained both airport codes and schedule times.`,
      };
    }

    const originCode = best.departure?.iata?.trim().toUpperCase() ?? "";
    const destCode = best.arrival?.iata?.trim().toUpperCase() ?? "";
    const [originAirport, destinationAirport] = await Promise.all([
      lookupAirportServer(originCode),
      lookupAirportServer(destCode),
    ]);

    const leg = mapAviationStackToLeg(best, {
      nowMs,
      originAirport,
      destinationAirport,
    });

    if (!leg) {
      return {
        ok: false,
        status: 422,
        message: `Flight ${value} is missing valid origin/destination codes or departure/arrival timestamps.`,
      };
    }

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

    return { ok: true, leg, warnings };
  } catch (error) {
    const rawMsg = error instanceof Error ? error.message : "Unknown AviationStack error";
    return {
      ok: false,
      status: 502,
      message: `Failed to fetch live flight data (${sanitizeErrorMessage(rawMsg)}).`,
    };
  }
}
