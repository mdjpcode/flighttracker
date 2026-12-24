import { CPH_MAP_URL, estimateCphWalkTime, normalizeGateLabel } from "./cphTransfer";
import { fetchWithTimeout, safeReadJson, sanitizeErrorMessage } from "./http";
import type {
  CphPassportControlInfo,
  CphPassportQueue,
  CphTransferInfo,
  SchengenCrossing,
} from "./types";

const CPH_WAIT_TIME_BASE = "https://api.cph.dk/wait-time/v1";
const LOCATION_ID_PATTERN = /^[\da-zA-Z_]{1,20}$/;

// Starter tier on developer.cph.dk allows 5 calls/min and 100 calls/week.
const LOCATIONS_TTL_MS = 24 * 60 * 60 * 1000;
const WAIT_TIME_TTL_MS = 10 * 60 * 1000;
const MANUAL_REFRESH_COOLDOWN_MS = 60 * 1000;

interface CphWaitTimeLocationRaw {
  LocationIdentifier?: string;
  LocationName?: string;
  LocationType?: string;
  Comment?: string;
}

interface CphQueueRaw {
  QueueName?: string;
  QueueWaitTimeMessage?: string;
  QueueDisplayedWaitingTime?: number;
  QueuePredictedWaitingTime?: number;
  QueueWaitTimeMinutes?: number;
  QueueWaitingTime?: number;
  QueueWaitTimeInterval?: {
    FromMinutes?: number;
    ToMinutes?: number;
  };
}

interface CphWaitTimeResponseRaw {
  LocationIdentifier?: string;
  LocationName?: string;
  QueueCollection?: CphQueueRaw[];
  UpdatedDateTime?: string;
}

interface CachedLocations {
  items: CphWaitTimeLocationRaw[];
  fetchedAtMs: number;
}

interface CachedPassportResult {
  info: CphPassportControlInfo;
  fetchedAtMs: number;
}

let locationsCache: CachedLocations | null = null;
const waitTimeCache = new Map<string, CachedPassportResult>();

export function resetCphTransferCache(): void {
  locationsCache = null;
  waitTimeCache.clear();
}

function asNonNegativeNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.round(value)
    : null;
}

function selectPassportLocation(
  locations: CphWaitTimeLocationRaw[],
  schengenCrossing: SchengenCrossing
): CphWaitTimeLocationRaw | null {
  const candidates = locations.filter((loc) => {
    const id = loc.LocationIdentifier?.trim() ?? "";
    if (!LOCATION_ID_PATTERN.test(id)) return false;
    const text = `${id} ${loc.LocationName ?? ""} ${loc.LocationType ?? ""} ${loc.Comment ?? ""}`;
    return /passport|border|immigration|paskontrol|\bpas\b/i.test(text);
  });

  if (candidates.length === 0) return null;

  if (schengenCrossing === "entering") {
    const entry = candidates.find((loc) =>
      /arr|entry|inbound|in\b|ankomst/i.test(`${loc.LocationIdentifier ?? ""} ${loc.LocationName ?? ""}`)
    );
    if (entry) return entry;
  } else if (schengenCrossing === "exiting") {
    const exit = candidates.find((loc) =>
      /dep|exit|outbound|out\b|afgang/i.test(`${loc.LocationIdentifier ?? ""} ${loc.LocationName ?? ""}`)
    );
    if (exit) return exit;
  }

  return candidates[0];
}

function normalizeQueues(rawQueues: unknown): {
  queues: CphPassportQueue[];
  minMinutes: number | null;
  maxMinutes: number | null;
} {
  if (!Array.isArray(rawQueues)) {
    return { queues: [], minMinutes: null, maxMinutes: null };
  }

  const queues: CphPassportQueue[] = [];
  let minMinutes: number | null = null;
  let maxMinutes: number | null = null;

  for (const item of rawQueues as CphQueueRaw[]) {
    if (!item || typeof item.QueueName !== "string" || !item.QueueName.trim()) {
      continue;
    }

    const fromMinutes = asNonNegativeNumber(item.QueueWaitTimeInterval?.FromMinutes);
    const toMinutes = asNonNegativeNumber(item.QueueWaitTimeInterval?.ToMinutes);
    const waitMinutes =
      asNonNegativeNumber(item.QueueWaitTimeMinutes) ??
      asNonNegativeNumber(item.QueueDisplayedWaitingTime) ??
      asNonNegativeNumber(item.QueueWaitingTime) ??
      asNonNegativeNumber(item.QueuePredictedWaitingTime);

    const low = fromMinutes ?? waitMinutes;
    const high = toMinutes ?? waitMinutes ?? fromMinutes;
    if (low !== null) {
      minMinutes = minMinutes === null ? low : Math.min(minMinutes, low);
    }
    if (high !== null) {
      maxMinutes = maxMinutes === null ? high : Math.max(maxMinutes, high);
    }

    queues.push({
      name: item.QueueName.trim(),
      fromMinutes,
      toMinutes,
      waitMinutes,
      message:
        typeof item.QueueWaitTimeMessage === "string" && item.QueueWaitTimeMessage.trim()
          ? item.QueueWaitTimeMessage.trim()
          : undefined,
    });
  }

  return { queues, minMinutes, maxMinutes };
}

async function fetchLocations(apiKey: string, nowMs: number): Promise<CphWaitTimeLocationRaw[]> {
  if (locationsCache && nowMs - locationsCache.fetchedAtMs < LOCATIONS_TTL_MS) {
    return locationsCache.items;
  }

  const res = await fetchWithTimeout(
    `${CPH_WAIT_TIME_BASE}/`,
    {
      headers: {
        "API-Key": apiKey,
        Accept: "application/json",
      },
      cache: "no-store",
    },
    6000
  );

  if (!res.ok) {
    throw new Error(`CPH Wait Time locations API returned HTTP ${res.status}`);
  }

  const payload = await safeReadJson<unknown>(res);
  const items = Array.isArray(payload) ? (payload as CphWaitTimeLocationRaw[]) : [];
  locationsCache = { items, fetchedAtMs: nowMs };
  return items;
}

async function fetchPassportControlWait(
  schengenCrossing: SchengenCrossing,
  forceRefresh: boolean
): Promise<CphPassportControlInfo> {
  const apiKey = process.env.CPH_API_KEY?.trim();
  if (!apiKey) {
    return {
      status: "unconfigured",
      queues: [],
      minMinutes: null,
      maxMinutes: null,
      error: "Set CPH_API_KEY on the server to fetch live CPH passport control queues.",
    };
  }

  const nowMs = Date.now();
  const cacheKey = schengenCrossing;
  const cached = waitTimeCache.get(cacheKey);
  if (cached) {
    const ageMs = nowMs - cached.fetchedAtMs;
    if (ageMs < WAIT_TIME_TTL_MS && (!forceRefresh || ageMs < MANUAL_REFRESH_COOLDOWN_MS)) {
      return {
        ...cached.info,
        cached: true,
      };
    }
  }

  try {
    const locations = await fetchLocations(apiKey, nowMs);
    const location = selectPassportLocation(locations, schengenCrossing);
    if (!location?.LocationIdentifier) {
      return {
        status: "unavailable",
        queues: [],
        minMinutes: null,
        maxMinutes: null,
        error: "CPH Wait Time API did not list a passport control location.",
      };
    }

    const locationId = location.LocationIdentifier.trim();
    const res = await fetchWithTimeout(
      `${CPH_WAIT_TIME_BASE}/${encodeURIComponent(locationId)}`,
      {
        headers: {
          "API-Key": apiKey,
          Accept: "application/json",
        },
        cache: "no-store",
      },
      6000
    );

    if (!res.ok) {
      throw new Error(`CPH Wait Time API returned HTTP ${res.status}`);
    }

    const payload = await safeReadJson<CphWaitTimeResponseRaw>(res);
    if (!payload) {
      throw new Error("CPH Wait Time API returned an empty or invalid response.");
    }

    const { queues, minMinutes, maxMinutes } = normalizeQueues(payload.QueueCollection);
    const info: CphPassportControlInfo = {
      status: "live",
      locationName: payload.LocationName?.trim() || location.LocationName?.trim() || "Passport control",
      queues,
      minMinutes,
      maxMinutes,
      updatedAtUtc: payload.UpdatedDateTime || new Date(nowMs).toISOString(),
      cached: false,
      stale: false,
    };

    waitTimeCache.set(cacheKey, { info, fetchedAtMs: nowMs });
    return info;
  } catch (err) {
    const message = sanitizeErrorMessage(
      err instanceof Error ? err.message : "Unable to load CPH passport control wait times."
    );
    if (cached) {
      return {
        ...cached.info,
        cached: true,
        stale: true,
        error: `${message} Showing cached data.`,
      };
    }
    return {
      status: "unavailable",
      queues: [],
      minMinutes: null,
      maxMinutes: null,
      error: message,
    };
  }
}

export async function getCphTransferInfo(params: {
  fromGate: string;
  toGate: string;
  schengenCrossing: SchengenCrossing;
  forceRefresh?: boolean;
}): Promise<CphTransferInfo> {
  const fromGate = normalizeGateLabel(params.fromGate);
  const toGate = normalizeGateLabel(params.toGate);
  const walk = estimateCphWalkTime(fromGate, toGate, params.schengenCrossing);
  const cphApiConfigured = Boolean(process.env.CPH_API_KEY?.trim());

  const passportControl: CphPassportControlInfo = walk.requiresPassportControl
    ? await fetchPassportControlWait(params.schengenCrossing, Boolean(params.forceRefresh))
    : {
        status: "not_required",
        queues: [],
        minMinutes: null,
        maxMinutes: null,
      };

  return {
    airportIata: "CPH",
    fromGate,
    toGate,
    walkMinutes: walk.walkMinutes,
    walkIsEstimate: true,
    walkNote: walk.note,
    requiresPassportControl: walk.requiresPassportControl,
    passportControl,
    mapUrl: CPH_MAP_URL,
    checkedAtUtc: new Date().toISOString(),
    cphApiConfigured,
  };
}
