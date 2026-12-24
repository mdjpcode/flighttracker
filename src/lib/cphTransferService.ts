import { CPH_MAP_URL, estimateCphWalkTime, normalizeGateLabel } from "./cphTransfer";
import { fetchWithTimeout, safeReadJson, sanitizeErrorMessage } from "./http";
import type {
  CphPassportControlInfo,
  CphPassportQueue,
  CphTransferInfo,
  SchengenCrossing,
} from "./types";

const CPH_WAIT_TIME_BASE = "https://api.cph.dk/wait-time/v1";
const LOCATION_ID_PATTERN = /^[\da-zA-Z_-]{1,50}$/;

// Starter tier on developer.cph.dk allows 5 calls/min and 100 calls/week.
const LOCATIONS_TTL_MS = 24 * 60 * 60 * 1000;
const WAIT_TIME_TTL_MS = 10 * 60 * 1000;
const MANUAL_REFRESH_COOLDOWN_MS = 60 * 1000;

interface CphWaitTimeLocation {
  id: string;
  name: string;
  type: string;
  comment: string;
}

interface CachedLocations {
  items: CphWaitTimeLocation[];
  shapeNote?: string;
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

function asTrimmedString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function extractString(obj: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const val = asTrimmedString(obj[key]);
    if (val) return val;
  }
  return "";
}

function normalizeLocationsPayload(payload: unknown): {
  items: CphWaitTimeLocation[];
  shapeNote?: string;
} {
  let rawList: unknown[] | null = null;
  let shapeNote: string | undefined;

  if (Array.isArray(payload)) {
    rawList = payload;
  } else if (payload && typeof payload === "object") {
    const record = payload as Record<string, unknown>;
    const wrappedKeys = ["locations", "Locations", "value", "items", "data", "Data"];
    for (const key of wrappedKeys) {
      if (Array.isArray(record[key])) {
        rawList = record[key] as unknown[];
        break;
      }
    }
    if (!rawList) {
      const firstArrayEntry = Object.values(record).find((v) => Array.isArray(v));
      if (Array.isArray(firstArrayEntry)) {
        rawList = firstArrayEntry;
      } else {
        const keys = Object.keys(record).slice(0, 8).join(", ");
        shapeNote = keys ? `Top-level keys: ${keys}` : "Empty JSON object.";
      }
    }
  } else {
    shapeNote = payload === null ? "Empty or non-JSON body." : `Unexpected type: ${typeof payload}.`;
  }

  if (!rawList) {
    return { items: [], shapeNote };
  }

  const items: CphWaitTimeLocation[] = [];
  for (const entry of rawList) {
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as Record<string, unknown>;
    const id = extractString(rec, "LocationIdentifier", "locationIdentifier", "id", "Id");
    const name = extractString(rec, "LocationName", "locationName", "name", "Name");
    const type = extractString(rec, "LocationType", "locationType", "type", "Type");
    const comment = extractString(rec, "Comment", "comment");
    if (!id) continue;
    items.push({ id, name, type, comment });
  }

  if (items.length === 0 && rawList.length > 0 && rawList[0] && typeof rawList[0] === "object") {
    const keys = Object.keys(rawList[0] as Record<string, unknown>).slice(0, 8).join(", ");
    shapeNote = keys ? `Item keys: ${keys}` : undefined;
  }

  return { items, shapeNote };
}

function selectPassportLocation(
  locations: CphWaitTimeLocation[],
  schengenCrossing: SchengenCrossing
): CphWaitTimeLocation | null {
  const candidates = locations.filter((loc) => {
    if (!LOCATION_ID_PATTERN.test(loc.id)) return false;
    const text = `${loc.id} ${loc.name} ${loc.type} ${loc.comment}`;
    return /passport|border|immigration|paskont|\bpas\b|\bpass\b|schengen/i.test(text);
  });

  if (candidates.length === 0) return null;

  if (schengenCrossing === "entering") {
    const entry = candidates.find((loc) =>
      /arr|entry|inbound|in\b|ankomst/i.test(`${loc.id} ${loc.name}`)
    );
    if (entry) return entry;
  } else if (schengenCrossing === "exiting") {
    const exit = candidates.find((loc) =>
      /dep|exit|outbound|out\b|afgang/i.test(`${loc.id} ${loc.name}`)
    );
    if (exit) return exit;
  }

  return candidates[0];
}

function formatAvailableLocations(locations: CphWaitTimeLocation[]): string {
  return locations
    .slice(0, 12)
    .map((loc) => (loc.name ? `${loc.id} (${loc.name})` : loc.id))
    .join(", ");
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

  for (const raw of rawQueues) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const queueName = extractString(item, "QueueName", "queueName");
    if (!queueName) continue;

    const intervalRaw = item.QueueWaitTimeInterval ?? item.queueWaitTimeInterval;
    const interval =
      intervalRaw && typeof intervalRaw === "object"
        ? (intervalRaw as Record<string, unknown>)
        : undefined;

    const fromMinutes = asNonNegativeNumber(interval?.FromMinutes ?? interval?.fromMinutes);
    const toMinutes = asNonNegativeNumber(interval?.ToMinutes ?? interval?.toMinutes);
    const waitMinutes =
      asNonNegativeNumber(item.QueueWaitTimeMinutes ?? item.queueWaitTimeMinutes) ??
      asNonNegativeNumber(item.QueueDisplayedWaitingTime ?? item.queueDisplayedWaitingTime) ??
      asNonNegativeNumber(item.QueueWaitingTime ?? item.queueWaitingTime) ??
      asNonNegativeNumber(item.QueuePredictedWaitingTime ?? item.queuePredictedWaitingTime);

    const low = fromMinutes ?? waitMinutes;
    const high = toMinutes ?? waitMinutes ?? fromMinutes;
    if (low !== null) {
      minMinutes = minMinutes === null ? low : Math.min(minMinutes, low);
    }
    if (high !== null) {
      maxMinutes = maxMinutes === null ? high : Math.max(maxMinutes, high);
    }

    const message = extractString(item, "QueueWaitTimeMessage", "queueWaitTimeMessage");
    queues.push({
      name: queueName,
      fromMinutes,
      toMinutes,
      waitMinutes,
      message: message || undefined,
    });
  }

  return { queues, minMinutes, maxMinutes };
}

async function fetchLocations(
  apiKey: string,
  nowMs: number
): Promise<{ items: CphWaitTimeLocation[]; shapeNote?: string }> {
  if (
    locationsCache &&
    locationsCache.items.length > 0 &&
    nowMs - locationsCache.fetchedAtMs < LOCATIONS_TTL_MS
  ) {
    return { items: locationsCache.items, shapeNote: locationsCache.shapeNote };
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
  const parsed = normalizeLocationsPayload(payload);
  if (parsed.items.length > 0) {
    locationsCache = { ...parsed, fetchedAtMs: nowMs };
  }
  return parsed;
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
    const { items: locations, shapeNote } = await fetchLocations(apiKey, nowMs);
    const location = selectPassportLocation(locations, schengenCrossing);
    if (!location) {
      const detail =
        locations.length > 0
          ? ` Available: ${formatAvailableLocations(locations)}.`
          : shapeNote
            ? ` ${shapeNote}`
            : "";
      return {
        status: "unavailable",
        queues: [],
        minMinutes: null,
        maxMinutes: null,
        error: `CPH Wait Time API did not list a passport control location.${detail}`,
      };
    }

    const res = await fetchWithTimeout(
      `${CPH_WAIT_TIME_BASE}/${encodeURIComponent(location.id)}`,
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

    const rawPayload = await safeReadJson<unknown>(res);
    if (!rawPayload || typeof rawPayload !== "object") {
      throw new Error("CPH Wait Time API returned an empty or invalid response.");
    }
    const payload = rawPayload as Record<string, unknown>;

    const { queues, minMinutes, maxMinutes } = normalizeQueues(
      payload.QueueCollection ?? payload.queueCollection
    );
    const info: CphPassportControlInfo = {
      status: "live",
      locationName:
        extractString(payload, "LocationName", "locationName") ||
        location.name ||
        "Passport control",
      queues,
      minMinutes,
      maxMinutes,
      updatedAtUtc:
        extractString(payload, "UpdatedDateTime", "updatedDateTime") ||
        new Date(nowMs).toISOString(),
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
