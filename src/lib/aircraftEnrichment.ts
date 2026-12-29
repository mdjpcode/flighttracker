import { fetchWithTimeout, safeReadJson } from "./http";
import type { AircraftEnrichment, AircraftPhoto, AircraftRouteInfo } from "./types";

const PHOTO_TTL_MS = 6 * 60 * 60_000; // Well within Planespotters' 24h caching limit
const ROUTE_TTL_MS = 30 * 60_000;
const MAX_CACHE_ENTRIES = 300;
const APP_USER_AGENT = "AeroFlight3D/1.0 (https://github.com/mdjpcode/flighttracker)";

const HEX_PATTERN = /^[0-9A-F]{6}$/;
const REG_PATTERN = /^[A-Z0-9-]{2,12}$/;
const CALLSIGN_PATTERN = /^[A-Z0-9]{2,8}$/;

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const photoCache = new Map<string, CacheEntry<AircraftPhoto | null>>();
const adsbdbCache = new Map<
  string,
  CacheEntry<{
    hex?: string;
    registration?: string;
    manufacturer?: string;
    typeName?: string;
    icaoType?: string;
    owner?: string;
    route: AircraftRouteInfo | null;
  } | null>
>();

export function resetAircraftEnrichmentCache(): void {
  photoCache.clear();
  adsbdbCache.clear();
}

function pruneMap<T>(map: Map<string, CacheEntry<T>>, nowMs: number): void {
  for (const [k, entry] of map.entries()) {
    if (entry.expiresAt <= nowMs) map.delete(k);
  }
  while (map.size > MAX_CACHE_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function isSafeHttpsUrl(raw: unknown): raw is string {
  if (typeof raw !== "string" || !raw.trim()) return false;
  try {
    return new URL(raw).protocol === "https:";
  } catch {
    return false;
  }
}

interface PlanespottersResponse {
  photos?: Array<{
    thumbnail?: { src?: string };
    thumbnail_large?: { src?: string };
    link?: string;
    photographer?: string;
  }>;
}

async function fetchPlanespottersPath(path: string): Promise<AircraftPhoto | null> {
  try {
    const res = await fetchWithTimeout(
      `https://api.planespotters.net/pub${path}`,
      {
        headers: { "User-Agent": APP_USER_AGENT },
        next: { revalidate: 3600 },
      },
      5000
    );
    if (!res.ok) return null;

    const payload = await safeReadJson<PlanespottersResponse>(res);
    const first = Array.isArray(payload?.photos) ? payload.photos[0] : undefined;
    if (!first) return null;

    const thumb = first.thumbnail?.src;
    const large = first.thumbnail_large?.src ?? thumb;
    if (!isSafeHttpsUrl(large) || !isSafeHttpsUrl(first.link)) {
      return null;
    }

    return {
      thumbnailSrc: isSafeHttpsUrl(thumb) ? thumb : large,
      largeSrc: large,
      link: first.link,
      photographer: first.photographer?.trim() || "Planespotters.net contributor",
    };
  } catch {
    return null;
  }
}

async function lookupPhoto(hex?: string, reg?: string): Promise<AircraftPhoto | null> {
  const key = `p:${reg ?? ""}|${hex ?? ""}`;
  const nowMs = Date.now();
  const cached = photoCache.get(key);
  if (cached && cached.expiresAt > nowMs) return cached.value;

  let photo: AircraftPhoto | null = null;
  if (reg) {
    photo = await fetchPlanespottersPath(`/photos/reg/${encodeURIComponent(reg)}`);
  }
  if (!photo && hex) {
    photo = await fetchPlanespottersPath(`/photos/hex/${encodeURIComponent(hex)}`);
  }

  photoCache.set(key, { value: photo, expiresAt: nowMs + PHOTO_TTL_MS });
  pruneMap(photoCache, nowMs);
  return photo;
}

interface AdsbdbResponse {
  response?: {
    aircraft?: {
      type?: string;
      icao_type?: string;
      manufacturer?: string;
      mode_s?: string;
      registration?: string;
      registered_owner?: string;
    };
    flightroute?: {
      callsign?: string;
      airline?: { name?: string };
      origin?: {
        iata_code?: string;
        icao_code?: string;
        name?: string;
      };
      destination?: {
        iata_code?: string;
        icao_code?: string;
        name?: string;
      };
    };
  };
}

async function lookupAdsbdb(
  hex?: string,
  reg?: string,
  callsign?: string
): Promise<{
  hex?: string;
  registration?: string;
  manufacturer?: string;
  typeName?: string;
  icaoType?: string;
  owner?: string;
  route: AircraftRouteInfo | null;
} | null> {
  let url: string | null = null;
  if (hex && callsign) {
    url = `https://api.adsbdb.com/v0/aircraft/${encodeURIComponent(hex)}?callsign=${encodeURIComponent(callsign)}`;
  } else if (hex) {
    url = `https://api.adsbdb.com/v0/aircraft/${encodeURIComponent(hex)}`;
  } else if (reg) {
    url = `https://api.adsbdb.com/v0/aircraft/${encodeURIComponent(reg)}${callsign ? `?callsign=${encodeURIComponent(callsign)}` : ""}`;
  } else if (callsign) {
    url = `https://api.adsbdb.com/v0/callsign/${encodeURIComponent(callsign)}`;
  }

  if (!url) return null;

  const key = `a:${hex ?? ""}|${reg ?? ""}|${callsign ?? ""}`;
  const nowMs = Date.now();
  const cached = adsbdbCache.get(key);
  if (cached && cached.expiresAt > nowMs) return cached.value;

  try {
    const res = await fetchWithTimeout(
      url,
      {
        headers: { "User-Agent": APP_USER_AGENT },
        next: { revalidate: 1800 },
      },
      5000
    );
    if (!res.ok) {
      adsbdbCache.set(key, { value: null, expiresAt: nowMs + ROUTE_TTL_MS });
      pruneMap(adsbdbCache, nowMs);
      return null;
    }

    const payload = await safeReadJson<AdsbdbResponse>(res);
    const ac = payload?.response?.aircraft;
    const fr = payload?.response?.flightroute;

    const route: AircraftRouteInfo | null =
      fr && (fr.origin?.iata_code || fr.origin?.icao_code) && (fr.destination?.iata_code || fr.destination?.icao_code)
        ? {
            callsign: fr.callsign?.trim().toUpperCase() || callsign || "",
            airlineName: fr.airline?.name?.trim() || undefined,
            originIata: fr.origin?.iata_code?.trim().toUpperCase() || undefined,
            originIcao: fr.origin?.icao_code?.trim().toUpperCase() || undefined,
            originName: fr.origin?.name?.trim() || undefined,
            destIata: fr.destination?.iata_code?.trim().toUpperCase() || undefined,
            destIcao: fr.destination?.icao_code?.trim().toUpperCase() || undefined,
            destName: fr.destination?.name?.trim() || undefined,
          }
        : null;

    const value = {
      hex: ac?.mode_s?.trim().toUpperCase() || hex,
      registration: ac?.registration?.trim().toUpperCase() || reg,
      manufacturer: ac?.manufacturer?.trim() || undefined,
      typeName: ac?.type?.trim() || undefined,
      icaoType: ac?.icao_type?.trim().toUpperCase() || undefined,
      owner: ac?.registered_owner?.trim() || undefined,
      route,
    };

    adsbdbCache.set(key, { value, expiresAt: nowMs + ROUTE_TTL_MS });
    pruneMap(adsbdbCache, nowMs);
    return value;
  } catch {
    return null;
  }
}

export async function lookupAircraftRoute(callsign: string, reg?: string, hex?: string) {
  if (!CALLSIGN_PATTERN.test(callsign)) return null;
  const result = await lookupAdsbdb(
    hex && HEX_PATTERN.test(hex) ? hex : undefined,
    reg && REG_PATTERN.test(reg) ? reg : undefined,
    callsign
  );
  return result?.route ?? null;
}

export async function lookupAircraftEnrichment(params: {
  hex?: string | null;
  reg?: string | null;
  callsign?: string | null;
}): Promise<AircraftEnrichment | null> {
  const rawHex = params.hex?.trim().toUpperCase() ?? "";
  const rawReg = params.reg?.trim().toUpperCase() ?? "";
  const rawCallsign = params.callsign?.trim().toUpperCase().replace(/\s+/g, "") ?? "";

  const hex = HEX_PATTERN.test(rawHex) ? rawHex : undefined;
  const reg = rawReg !== "N/A" && REG_PATTERN.test(rawReg) ? rawReg : undefined;
  const callsign = CALLSIGN_PATTERN.test(rawCallsign) ? rawCallsign : undefined;

  if (!hex && !reg && !callsign) {
    return null;
  }

  // Run adsbdb first if we lack registration/hex so Planespotters can use resolved reg/hex
  const adsbdbPromise = lookupAdsbdb(hex, reg, callsign);
  const initialPhotoPromise = hex || reg ? lookupPhoto(hex, reg) : Promise.resolve(null);

  const [meta, initialPhoto] = await Promise.all([adsbdbPromise, initialPhotoPromise]);

  let photo = initialPhoto;
  if (!photo && (meta?.registration || meta?.hex) && (meta.registration !== reg || meta.hex !== hex)) {
    photo = await lookupPhoto(meta.hex, meta.registration);
  }

  return {
    hex: meta?.hex ?? hex,
    registration: meta?.registration ?? reg,
    manufacturer: meta?.manufacturer,
    typeName: meta?.typeName,
    icaoType: meta?.icaoType,
    owner: meta?.owner,
    photo,
    route: meta?.route ?? null,
    routeChecked: Boolean(callsign),
  };
}
