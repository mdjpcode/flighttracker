import { fetchFromAeroDataBox } from "@/lib/aeroDataBox";
import { fetchAdsbLolPosition, resetAdsbLolCache } from "@/lib/adsbLol";
import { classifyAirLabsError, mapAirLabsToLeg, type AirLabsFlightItem } from "@/lib/airLabs";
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

export type FlightLookupSource = `${FlightDataSource}${"" | "-cache" | "-stale"}`;

const providerNames = {
  aviationstack: "AviationStack",
  airlabs: "AirLabs",
  aerodatabox: "AeroDataBox",
};

export interface FlightLookupResult {
  status: number;
  body: {
    leg?: FlightLeg;
    source?: FlightLookupSource;
    livePositionSource?: "aviationstack" | "airlabs" | "adsb.lol";
    cachedAt?: string;
    warning?: string;
    error?: string;
  };
}

interface AviationStackResponse {
  data?: AviationStackFlightItem[];
  error?: { code?: string; message?: string };
}

interface AirLabsResponse {
  response?: AirLabsFlightItem | null;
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
  // Keep AviationStack/AirLabs live positions if they are already present and fresh (< 2 min)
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
  rawDate?: string | null,
  automatic = false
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
  const airLabsKey = process.env.AIRLABS_API_KEY?.trim();
  const aeroDataBoxKey = process.env.AERODATABOX_API_KEY?.trim();
  if (!aviationStackKey && !airLabsKey && !aeroDataBoxKey) {
    return {
      status: 503,
      body: {
        error:
          "No flight provider configured. Add AERODATABOX_API_KEY, AVIATIONSTACK_API_KEY or AIRLABS_API_KEY to Vercel Environment Variables (or .env.local) and redeploy.",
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
    airLabsKey,
    aeroDataBoxKey,
    manualRefresh: forceRefresh,
    datedSearch: Boolean(targetDate && !automatic),
    staleEntry: cached,
  });
  inflightRequests.set(cacheKey, promise);

  try {
    const result = await promise;
    if (targetDate && result.status === 404) {
      // A manual tap just after an automatic miss should not spend both quotas again.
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
  aviationStackKey?: string;
  airLabsKey?: string;
  aeroDataBoxKey?: string;
  manualRefresh: boolean;
  datedSearch: boolean;
  staleEntry?: CacheEntry;
}): Promise<FlightLookupResult> {
  const { param, value, targetDate, cacheKey, aviationStackKey, airLabsKey, staleEntry } = args;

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

  // Use date-specific schedules for planning and conserve units on travel day.
  const providers: FlightDataSource[] = args.manualRefresh
    ? ["aviationstack", "aerodatabox", "airlabs"]
    : args.datedSearch
      ? ["aerodatabox", "airlabs", "aviationstack"]
      : ["airlabs", "aerodatabox", "aviationstack"];
  const keys = { aviationstack: aviationStackKey, airlabs: airLabsKey, aerodatabox: args.aeroDataBoxKey };
  let failure: { status: number; message: string } | undefined;
  for (const provider of providers) {
    const key = keys[provider];
    if (!key || Date.now() < (retryAfter.get(provider) ?? 0)) continue;
    const name = providerNames[provider];
    const lookup = provider === "aviationstack" ? fetchFromAviationStack : fetchFromAirLabs;
    const result: ProviderResult = provider === "aerodatabox"
      ? await fetchFromAeroDataBox(value, key, targetDate)
      : await lookup(param, value, key, targetDate);
    if (result.ok) {
      const warnings = failure
        ? [`${failure.message} Served via ${name}.`, ...result.warnings]
        : result.warnings;
      return finalizeSuccess(cacheKey, provider, result.leg, warnings);
    }
    if (result.status === 429) {
      const cooldown = "monthlyLimit" in result && result.monthlyLimit ? 6 * 60 * 60_000 : 60_000;
      retryAfter.set(provider, Date.now() + cooldown);
    }
    failure = {
      status: result.status,
      message: failure ? `${failure.message} ${name} fallback also failed: ${result.message}` : result.message,
    };
  }
  if (!failure) {
    return tryStaleFallback(429, "Flight providers are rate limited. Try again later.");
  }
  if (failure.status === 429 || failure.status >= 500) {
    return tryStaleFallback(failure.status, failure.message);
  }
  return { status: failure.status, body: { error: failure.message } };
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
      `No live GPS position from ${providerNames[provider]} or ADSB.lol yet; showing schedule-based progress.`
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

async function fetchFromAirLabs(
  param: "flight_iata" | "flight_icao",
  value: string,
  apiKey: string,
  targetDate?: string
): Promise<ProviderResult> {
  try {
    const url = `https://airlabs.co/api/v9/flight?${param}=${encodeURIComponent(
      value
    )}&api_key=${encodeURIComponent(apiKey)}`;

    const res = await fetchWithTimeout(
      url,
      {
        headers: { "User-Agent": "AeroFlight3D/1.0" },
        cache: "no-store",
      },
      8000
    );

    const payload = await safeReadJson<AirLabsResponse>(res);

    if (payload?.error) {
      const mapped = classifyAirLabsError(
        payload.error.code,
        payload.error.message ? sanitizeErrorMessage(payload.error.message) : undefined,
        res.status
      );
      return {
        ok: false, ...mapped,
        monthlyLimit: payload.error.code?.toLowerCase() === "month_limit_exceeded",
      };
    }

    if (!res.ok) {
      const mapped = classifyAirLabsError(undefined, undefined, res.status);
      return { ok: false, status: mapped.status, message: mapped.message };
    }

    const item = payload?.response;
    if (!item || typeof item !== "object") {
      return {
        ok: false,
        status: 404,
        message: `No active or scheduled flight found for ${value} in AirLabs.`,
      };
    }

    const originCode = item.dep_iata?.trim().toUpperCase() ?? "";
    const destCode = item.arr_iata?.trim().toUpperCase() ?? "";
    const [originAirport, destinationAirport] = await Promise.all([
      lookupAirportServer(originCode),
      lookupAirportServer(destCode),
    ]);

    const nowMs = Date.now();
    const leg = mapAirLabsToLeg(item, {
      nowMs,
      originAirport,
      destinationAirport,
    });

    if (!leg) {
      return {
        ok: false,
        status: 422,
        message: `AirLabs returned flight ${value}, but origin/destination codes or timestamps were missing.`,
      };
    }

    if (targetDate && leg.flightDate && leg.flightDate !== targetDate) {
      return {
        ok: false,
        status: 404,
        message: `AirLabs returned ${value} for ${leg.flightDate}, not ${targetDate}. Live feeds usually cover today's flights; enter times manually for other dates.`,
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
    const rawMsg = error instanceof Error ? error.message : "Unknown AirLabs error";
    return {
      ok: false,
      status: 502,
      message: `Failed to fetch AirLabs flight data (${sanitizeErrorMessage(rawMsg)}).`,
    };
  }
}
