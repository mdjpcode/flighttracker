import { fetchWithTimeout } from "./http";
import type { LivePosition } from "./types";

const ADSBLOL_CACHE_TTL_MS = 30_000; // Conserve 500 req/day keyless (1,000/day adhoc) quota
// These counters apply to one warm server instance. Keep rolling windows
// across midnight, while the daily request and data budgets reset at UTC midnight.
const DAY_MS = 86_400_000;
const requests: number[] = [];
let day = -1;
let dailyCount = 0;
let dailyBytes = 0;
let blockedUntil = 0;

function reserveRequest(now: number, keyed: boolean): boolean {
  if (now < blockedUntil) return false;
  if (day !== Math.floor(now / DAY_MS)) {
    day = Math.floor(now / DAY_MS);
    dailyCount = 0;
    dailyBytes = 0;
  }
  while (requests.length && requests[0] <= now - 3600_000) requests.shift();
  if (
    dailyCount >= (keyed ? 1000 : 500) || dailyBytes >= 1_000_000_000 ||
    requests.length >= 300 || (requests.at(-120) ?? -Infinity) > now - 60_000 ||
    (requests.at(-20) ?? -Infinity) > now - 30_000
  ) return false;
  requests.push(now);
  dailyCount++;
  return true;
}

function pauseRequests(header: string | null) {
  const now = Date.now();
  const value = header?.trim() ?? "";
  const until = /^\d+$/.test(value) ? now + Number(value) * 1000 : Date.parse(value);
  blockedUntil = Math.max(blockedUntil, until > now ? until : now + 60_000);
}

const MAX_CACHE_ENTRIES = 200;

interface AdsbLolAircraft {
  hex?: string;
  flight?: string;
  r?: string;
  t?: string;
  lat?: number;
  lon?: number;
  alt_baro?: number | string;
  gs?: number;
  track?: number;
  baro_rate?: number;
  seen_pos?: number;
}

interface AdsbLolResponse {
  ac?: AdsbLolAircraft[];
  now?: number;
}

export interface AdsbLolMatch {
  livePosition: LivePosition;
  onGround?: boolean;
  icao24?: string;
  registration?: string;
  aircraftType?: string;
  callsign?: string;
}

interface CacheEntry {
  value: AdsbLolMatch | null;
  expiresAt: number;
}

const cache = new Map<string, CacheEntry>();

export function resetAdsbLolCache(): void {
  cache.clear();
  requests.length = 0;
  day = -1;
  blockedUntil = 0;
}

function pruneCache(nowMs: number): void {
  for (const [key, entry] of cache.entries()) {
    if (entry.expiresAt <= nowMs) {
      cache.delete(key);
    }
  }
  while (cache.size > MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

export function parseAdsbLolAircraft(
  ac: AdsbLolAircraft | undefined,
  nowMs: number = Date.now()
): AdsbLolMatch | null {
  if (!ac) return null;
  if (
    typeof ac.lat !== "number" ||
    typeof ac.lon !== "number" ||
    !Number.isFinite(ac.lat) ||
    !Number.isFinite(ac.lon) ||
    ac.lat < -90 ||
    ac.lat > 90 ||
    ac.lon < -180 ||
    ac.lon > 180
  ) {
    return null;
  }

  const altitudeFt =
    typeof ac.alt_baro === "number" && Number.isFinite(ac.alt_baro) && ac.alt_baro > 0
      ? Math.round(ac.alt_baro)
      : 0;
  const groundSpeedKts =
    typeof ac.gs === "number" && Number.isFinite(ac.gs) && ac.gs > 0
      ? Math.round(ac.gs)
      : 0;
  const headingDeg =
    typeof ac.track === "number" && Number.isFinite(ac.track)
      ? Math.round(((ac.track % 360) + 360) % 360)
      : 0;
  const verticalRateFpm =
    typeof ac.baro_rate === "number" && Number.isFinite(ac.baro_rate)
      ? Math.round(ac.baro_rate)
      : 0;

  const icao24 =
    typeof ac.hex === "string" && /^[0-9a-f]{6}$/i.test(ac.hex.trim())
      ? ac.hex.trim().toUpperCase()
      : undefined;

  const seenOffsetMs =
    typeof ac.seen_pos === "number" && Number.isFinite(ac.seen_pos) && ac.seen_pos >= 0
      ? Math.round(ac.seen_pos * 1000)
      : 0;

  const onGround =
    ac.alt_baro === "ground" || (altitudeFt === 0 && groundSpeedKts < 45);

  return {
    livePosition: {
      lat: ac.lat,
      lon: ac.lon,
      altitudeFt,
      groundSpeedKts,
      headingDeg,
      verticalRateFpm,
      updatedAtUtc: new Date(Math.max(0, nowMs - seenOffsetMs)).toISOString(),
      source: "adsb.lol",
      icao24,
    },
    onGround,
    icao24,
    registration: ac.r?.trim().toUpperCase() || undefined,
    aircraftType: ac.t?.trim().toUpperCase() || undefined,
    callsign: ac.flight?.trim().toUpperCase() || undefined,
  };
}

const pending = new Map<string, Promise<AdsbLolMatch | null>>();

async function queryAdsbLol(path: string, cacheKey: string): Promise<AdsbLolMatch | null> {
  const existing = pending.get(cacheKey);
  if (existing) return existing;
  const request = loadAdsbLol(path, cacheKey);
  pending.set(cacheKey, request);
  try {
    return await request;
  } finally {
    pending.delete(cacheKey);
  }
}

async function loadAdsbLol(path: string, cacheKey: string): Promise<AdsbLolMatch | null> {
  const nowMs = Date.now();
  const cached = cache.get(cacheKey);
  if (cached && cached.expiresAt > nowMs) {
    return cached.value;
  }

  const headers: Record<string, string> = {
    "User-Agent": "ManPlqFlightTracker/1.0 (https://github.com/mdjpcode/flighttracker)",
  };
  const apiKey = process.env.ADSBLOL_API_KEY?.trim();
  if (!reserveRequest(nowMs, Boolean(apiKey))) return null;
  if (apiKey) {
    headers["x-api-key"] = apiKey;
  }

  try {
    const res = await fetchWithTimeout(
      `https://api.adsb.lol${path}`,
      { headers, cache: "no-store", redirect: "error" },
      5000
    );

    if (res.status === 429) {
      pauseRequests(res.headers.get("Retry-After"));
      return null;
    }
    if (!res.ok) {
      cache.set(cacheKey, { value: null, expiresAt: nowMs + ADSBLOL_CACHE_TTL_MS });
      pruneCache(nowMs);
      return null;
    }

    const data = await res.arrayBuffer();
    dailyBytes += data.byteLength;
    const payload = JSON.parse(new TextDecoder().decode(data)) as AdsbLolResponse;
    const list = Array.isArray(payload?.ac) ? payload.ac : [];
    const match =
      list.map((item) => parseAdsbLolAircraft(item, nowMs)).find(Boolean) ?? null;

    cache.set(cacheKey, { value: match, expiresAt: nowMs + ADSBLOL_CACHE_TTL_MS });
    pruneCache(nowMs);
    return match;
  } catch {
    return null;
  }
}

/**
 * Look up live ADS-B telemetry on ADSB.lol (ODbL 1.0) by ICAO callsign,
 * falling back to aircraft registration when available.
 */
export async function fetchAdsbLolPosition(identifiers: {
  callsign?: string;
  registration?: string;
}): Promise<AdsbLolMatch | null> {
  const cleanCallsign = identifiers.callsign?.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (cleanCallsign && /^[A-Z0-9]{3,8}$/.test(cleanCallsign)) {
    const byCallsign = await queryAdsbLol(
      `/v2/callsign/${encodeURIComponent(cleanCallsign)}`,
      `cs:${cleanCallsign}`
    );
    if (byCallsign) return byCallsign;
  }

  const cleanReg = identifiers.registration?.trim().toUpperCase();
  if (cleanReg && cleanReg !== "N/A" && /^[A-Z0-9-]{2,12}$/.test(cleanReg)) {
    return queryAdsbLol(
      `/v2/reg/${encodeURIComponent(cleanReg)}`,
      `reg:${cleanReg}`
    );
  }

  return null;
}

/**
 * Look up where the physical aircraft (tail/hex) is right now, independent of
 * the scheduled outbound flight callsign — used for inbound-aircraft checks.
 */
export async function fetchAdsbLolByAircraft(identifiers: {
  reg?: string;
  hex?: string;
}): Promise<AdsbLolMatch | null> {
  const cleanReg = identifiers.reg?.trim().toUpperCase();
  if (cleanReg && cleanReg !== "N/A" && /^[A-Z0-9-]{2,12}$/.test(cleanReg)) {
    const byReg = await queryAdsbLol(
      `/v2/reg/${encodeURIComponent(cleanReg)}`,
      `reg:${cleanReg}`
    );
    if (byReg) return byReg;
  }

  const cleanHex = identifiers.hex?.trim().toUpperCase();
  if (cleanHex && /^[0-9A-F]{6}$/.test(cleanHex)) {
    return queryAdsbLol(
      `/v2/hex/${encodeURIComponent(cleanHex)}`,
      `hex:${cleanHex}`
    );
  }

  return null;
}
