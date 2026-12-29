import {
  normalizeBaggageBelt,
  normalizeFlightDate,
  normalizeFlightIata,
  parseAviationStackTimeToUtc,
  parseFlightQuery,
  type MapFlightOptions,
} from "./aviationStack";
import type { FlightLeg, FlightStatus, LivePosition } from "./types";

export const AERODATABOX_RAPIDAPI_HOST = "aerodatabox.p.rapidapi.com";
export const AERODATABOX_BASE_URL = `https://${AERODATABOX_RAPIDAPI_HOST}`;

const HEX_24_PATTERN = /^[0-9A-F]{6}$/;

export interface AeroDataBoxDateTime {
  utc?: string | null;
  local?: string | null;
}

export interface AeroDataBoxAirport {
  icao?: string | null;
  iata?: string | null;
  localCode?: string | null;
  name?: string | null;
  shortName?: string | null;
  municipalityName?: string | null;
  location?: {
    lat?: number | null;
    lon?: number | null;
  } | null;
  countryCode?: string | null;
  timeZone?: string | null;
}

export interface AeroDataBoxMovement {
  airport?: AeroDataBoxAirport | null;
  scheduledTime?: AeroDataBoxDateTime | null;
  revisedTime?: AeroDataBoxDateTime | null;
  runwayTime?: AeroDataBoxDateTime | null;
  predictedTime?: AeroDataBoxDateTime | null;
  terminal?: string | null;
  checkInDesk?: string | null;
  gate?: string | null;
  baggageBelt?: string | null;
  runway?: string | null;
  quality?: string[] | null;
}

export interface AeroDataBoxDistance {
  meter?: number | null;
  km?: number | null;
  mile?: number | null;
  nm?: number | null;
  feet?: number | null;
}

export interface AeroDataBoxSpeed {
  kt?: number | null;
  kmPerHour?: number | null;
  meterPerSecond?: number | null;
  miPerHour?: number | null;
}

export interface AeroDataBoxLocation {
  pressureAltitude?: AeroDataBoxDistance | null;
  altitude?: AeroDataBoxDistance | null;
  groundSpeed?: AeroDataBoxSpeed | null;
  trueTrack?: {
    deg?: number | null;
    rad?: number | null;
  } | null;
  vsiFpm?: number | null;
  reportedAtUtc?: string | null;
  lat?: number | null;
  lon?: number | null;
}

export interface AeroDataBoxFlightItem {
  departure?: AeroDataBoxMovement | null;
  arrival?: AeroDataBoxMovement | null;
  lastUpdatedUtc?: string | null;
  number?: string | null;
  callSign?: string | null;
  status?: string | null;
  codeshareStatus?: string | null;
  isCargo?: boolean | null;
  aircraft?: {
    reg?: string | null;
    modeS?: string | null;
    model?: string | null;
  } | null;
  airline?: {
    name?: string | null;
    iata?: string | null;
    icao?: string | null;
  } | null;
  location?: AeroDataBoxLocation | null;
}

export interface AeroDataBoxErrorPayload {
  message?: string;
  details?: string | null;
}

/**
 * Build the RapidAPI AeroDataBox Flight Status URL.
 * Uses `CallSign` for 3-letter ICAO callsigns and `Number` for IATA flight numbers.
 * Leaves `withFlightPlan=false` and `withAircraftImage=false` to avoid extra unit billing.
 */
export function buildAeroDataBoxFlightUrl(
  param: "flight_iata" | "flight_icao",
  value: string,
  targetDate?: string
): string {
  const searchBy = param === "flight_icao" ? "CallSign" : "Number";
  const encodedValue = encodeURIComponent(value);
  const path = targetDate
    ? `/flights/${searchBy}/${encodedValue}/${encodeURIComponent(targetDate)}`
    : `/flights/${searchBy}/${encodedValue}`;

  const query = new URLSearchParams({
    withAircraftImage: "false",
    withLocation: "true",
    withFlightPlan: "false",
  });
  if (targetDate) {
    query.set("dateLocalRole", "Departure");
  }

  return `${AERODATABOX_BASE_URL}${path}?${query.toString()}`;
}

/**
 * Parse an AeroDataBox timestamp string (which may use a space instead of `T`,
 * e.g. `"2026-12-26 10:30Z"` or `"2026-12-26 11:30+01:00"`) into canonical ISO UTC.
 */
export function parseAeroDataBoxIsoString(raw?: string | null): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const normalized = trimmed.replace(/^(\d{4}-\d{2}-\d{2})\s+/, "$1T");
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

/**
 * Parse an AeroDataBox `DateTimeContract` (`{ utc, local }`) into ISO UTC.
 */
export function parseAeroDataBoxDateTimeToUtc(
  dt?: AeroDataBoxDateTime | null,
  ianaTimezone?: string | null
): string | null {
  if (!dt) return null;

  const fromUtc = parseAeroDataBoxIsoString(dt.utc);
  if (fromUtc) return fromUtc;

  const localRaw = dt.local?.trim();
  if (!localRaw) return null;
  const hasExplicitZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(localRaw);
  if (hasExplicitZone) {
    return parseAeroDataBoxIsoString(localRaw);
  }
  return parseAviationStackTimeToUtc(localRaw, ianaTimezone);
}

/**
 * Extract the departure-local YYYY-MM-DD calendar date from an AeroDataBox flight item.
 */
export function extractAeroDataBoxFlightDate(
  item: AeroDataBoxFlightItem
): string | null {
  const dep = item.departure;
  const candidates = [
    dep?.scheduledTime?.local?.slice(0, 10),
    dep?.revisedTime?.local?.slice(0, 10),
    dep?.runwayTime?.local?.slice(0, 10),
    dep?.predictedTime?.local?.slice(0, 10),
    dep?.scheduledTime?.utc?.slice(0, 10),
    dep?.revisedTime?.utc?.slice(0, 10),
    dep?.runwayTime?.utc?.slice(0, 10),
    dep?.predictedTime?.utc?.slice(0, 10),
  ];

  for (const candidate of candidates) {
    const normalized = normalizeFlightDate(candidate);
    if (normalized) return normalized;
  }
  return null;
}

/**
 * Map AeroDataBox `FlightStatus` enum values into our internal `FlightStatus`.
 */
export function mapAeroDataBoxStatus(raw?: string | null): FlightStatus {
  switch ((raw ?? "").trim().toLowerCase()) {
    case "enroute":
    case "departed":
    case "approaching":
      return "in_flight";
    case "arrived":
      return "landed";
    case "boarding":
    case "gateclosed":
      return "boarding";
    case "delayed":
      return "delayed";
    case "canceled":
    case "cancelled":
    case "canceleduncertain":
    case "cancelleduncertain":
      return "cancelled";
    case "diverted":
      return "diverted";
    case "expected":
    case "checkin":
    case "unknown":
    default:
      return "scheduled";
  }
}

function formatTerminal(raw?: string | null): string {
  const cleaned = raw?.trim();
  if (!cleaned) return "Terminal TBD";
  return /^terminal\b/i.test(cleaned) ? cleaned : `Terminal ${cleaned}`;
}

function diffMinutesClamped(scheduledIso: string, effectiveIso?: string): number {
  if (!effectiveIso) return 0;
  const scheduledMs = Date.parse(scheduledIso);
  const effectiveMs = Date.parse(effectiveIso);
  if (!Number.isFinite(scheduledMs) || !Number.isFinite(effectiveMs)) return 0;
  return Math.max(0, Math.round((effectiveMs - scheduledMs) / 60_000));
}

function extractAltitudeFt(location: AeroDataBoxLocation): number {
  const candidates = [location.altitude, location.pressureAltitude];
  for (const dist of candidates) {
    if (!dist) continue;
    if (typeof dist.feet === "number" && Number.isFinite(dist.feet) && dist.feet > 0) {
      return Math.round(dist.feet);
    }
    if (typeof dist.meter === "number" && Number.isFinite(dist.meter) && dist.meter > 0) {
      return Math.round(dist.meter * 3.28084);
    }
  }
  return 0;
}

function extractGroundSpeedKts(location: AeroDataBoxLocation): number {
  const speed = location.groundSpeed;
  if (!speed) return 0;
  if (typeof speed.kt === "number" && Number.isFinite(speed.kt) && speed.kt > 0) {
    return Math.round(speed.kt);
  }
  if (
    typeof speed.kmPerHour === "number" &&
    Number.isFinite(speed.kmPerHour) &&
    speed.kmPerHour > 0
  ) {
    return Math.round(speed.kmPerHour * 0.539957);
  }
  if (
    typeof speed.meterPerSecond === "number" &&
    Number.isFinite(speed.meterPerSecond) &&
    speed.meterPerSecond > 0
  ) {
    return Math.round(speed.meterPerSecond * 1.94384);
  }
  return 0;
}

function hasValidMovementTimes(movement?: AeroDataBoxMovement | null): boolean {
  if (!movement) return false;
  return Boolean(
    movement.scheduledTime?.utc ||
      movement.scheduledTime?.local ||
      movement.revisedTime?.utc ||
      movement.revisedTime?.local ||
      movement.runwayTime?.utc ||
      movement.runwayTime?.local ||
      movement.predictedTime?.utc ||
      movement.predictedTime?.local
  );
}

/**
 * Collect sorted unique YYYY-MM-DD departure dates present in valid AeroDataBox items.
 */
export function collectAeroDataBoxAvailableDates(
  items: AeroDataBoxFlightItem[]
): string[] {
  const dates = new Set<string>();
  for (const item of items) {
    if (!item?.departure?.airport?.iata || !item?.arrival?.airport?.iata) continue;
    if (!hasValidMovementTimes(item.departure) || !hasValidMovementTimes(item.arrival)) {
      continue;
    }
    const date = extractAeroDataBoxFlightDate(item);
    if (date) dates.add(date);
  }
  return Array.from(dates).sort();
}

/**
 * Pick the most relevant flight instance when AeroDataBox returns multiple records.
 * When `targetDate` (YYYY-MM-DD) is provided, strictly filters to matching departure-local dates.
 */
export function selectBestAeroDataBoxCandidate(
  items: AeroDataBoxFlightItem[],
  nowMs: number = Date.now(),
  targetDate?: string | null
): AeroDataBoxFlightItem | null {
  const valid = items.filter(
    (item) =>
      Boolean(item?.departure?.airport?.iata) &&
      Boolean(item?.arrival?.airport?.iata) &&
      hasValidMovementTimes(item.departure) &&
      hasValidMovementTimes(item.arrival)
  );

  if (valid.length === 0) return null;

  const normalizedTargetDate = targetDate ? normalizeFlightDate(targetDate) : null;
  const pool = normalizedTargetDate
    ? valid.filter((item) => extractAeroDataBoxFlightDate(item) === normalizedTargetDate)
    : valid;

  if (pool.length === 0) return null;

  const statusRank = (item: AeroDataBoxFlightItem): number => {
    switch (mapAeroDataBoxStatus(item.status)) {
      case "in_flight":
        return 0;
      case "diverted":
      case "incident":
        return 1;
      case "boarding":
      case "delayed":
      case "scheduled":
        return 2;
      case "landed":
        return 3;
      case "cancelled":
        return 4;
      default:
        return 5;
    }
  };

  const codeshareRank = (item: AeroDataBoxFlightItem): number => {
    switch ((item.codeshareStatus ?? "").toLowerCase()) {
      case "isoperator":
        return 0;
      case "unknown":
      case "":
        return 1;
      default:
        return 2;
    }
  };

  const timeDistance = (item: AeroDataBoxFlightItem): number => {
    const depIso =
      parseAeroDataBoxDateTimeToUtc(
        item.departure?.scheduledTime,
        item.departure?.airport?.timeZone
      ) ??
      parseAeroDataBoxDateTimeToUtc(
        item.departure?.revisedTime,
        item.departure?.airport?.timeZone
      );
    if (!depIso) return Number.POSITIVE_INFINITY;
    return Math.abs(Date.parse(depIso) - nowMs);
  };

  return [...pool].sort((a, b) => {
    const rankDiff = statusRank(a) - statusRank(b);
    if (rankDiff !== 0) return rankDiff;

    const aHasLive = Boolean(
      typeof a.location?.lat === "number" && typeof a.location?.lon === "number"
    );
    const bHasLive = Boolean(
      typeof b.location?.lat === "number" && typeof b.location?.lon === "number"
    );
    if (aHasLive !== bHasLive) return aHasLive ? -1 : 1;

    const opDiff = codeshareRank(a) - codeshareRank(b);
    if (opDiff !== 0) return opDiff;

    return timeDistance(a) - timeDistance(b);
  })[0];
}

/**
 * Map an AeroDataBox `FlightContract` item into our internal `FlightLeg` model.
 */
export function mapAeroDataBoxToLeg(
  item: AeroDataBoxFlightItem,
  nowMsOrOptions: number | MapFlightOptions = Date.now()
): FlightLeg | null {
  const options: MapFlightOptions =
    typeof nowMsOrOptions === "number" ? { nowMs: nowMsOrOptions } : nowMsOrOptions;
  const nowMs = options.nowMs ?? Date.now();

  const originIata = item.departure?.airport?.iata?.trim().toUpperCase();
  const destinationIata = item.arrival?.airport?.iata?.trim().toUpperCase();
  if (!originIata || !destinationIata) {
    return null;
  }

  const originTimezone =
    item.departure?.airport?.timeZone?.trim() || options.originAirport?.timezone || undefined;
  const destinationTimezone =
    item.arrival?.airport?.timeZone?.trim() || options.destinationAirport?.timezone || undefined;

  const depScheduled = parseAeroDataBoxDateTimeToUtc(
    item.departure?.scheduledTime,
    originTimezone
  );
  const depRevised = parseAeroDataBoxDateTimeToUtc(
    item.departure?.revisedTime,
    originTimezone
  );
  const depRunway = parseAeroDataBoxDateTimeToUtc(
    item.departure?.runwayTime,
    originTimezone
  );
  const depPredicted = parseAeroDataBoxDateTimeToUtc(
    item.departure?.predictedTime,
    originTimezone
  );

  const arrScheduled = parseAeroDataBoxDateTimeToUtc(
    item.arrival?.scheduledTime,
    destinationTimezone
  );
  const arrRevised = parseAeroDataBoxDateTimeToUtc(
    item.arrival?.revisedTime,
    destinationTimezone
  );
  const arrRunway = parseAeroDataBoxDateTimeToUtc(
    item.arrival?.runwayTime,
    destinationTimezone
  );
  const arrPredicted = parseAeroDataBoxDateTimeToUtc(
    item.arrival?.predictedTime,
    destinationTimezone
  );

  const scheduledDepartureUtc = depScheduled ?? depRevised ?? depRunway ?? depPredicted;
  const scheduledArrivalUtc = arrScheduled ?? arrRevised ?? arrRunway ?? arrPredicted;
  if (!scheduledDepartureUtc || !scheduledArrivalUtc) {
    return null;
  }

  const estimatedDepartureUtc = depRevised ?? depRunway ?? depPredicted ?? undefined;
  const estimatedArrivalUtc = arrRevised ?? arrRunway ?? arrPredicted ?? undefined;

  const depDelay = diffMinutesClamped(scheduledDepartureUtc, estimatedDepartureUtc);
  const arrDelay = diffMinutesClamped(scheduledArrivalUtc, estimatedArrivalUtc);
  const delayMinutes = Math.max(depDelay, arrDelay);

  const rawNumber = item.number?.trim().toUpperCase().replace(/\s+/g, "") ?? "";
  const rawCallSign = item.callSign?.trim().toUpperCase().replace(/\s+/g, "") ?? "";
  const flightNumber =
    parseFlightQuery(rawNumber)?.normalized ??
    normalizeFlightIata(rawNumber) ??
    (rawNumber || rawCallSign || "FL000");

  const rawModeS = item.aircraft?.modeS?.trim().toUpperCase() ?? "";
  const icao24 = HEX_24_PATTERN.test(rawModeS) ? rawModeS : undefined;
  const registration = item.aircraft?.reg?.trim().toUpperCase() || "N/A";
  const status = mapAeroDataBoxStatus(item.status);

  let livePosition: LivePosition | undefined;
  const loc = item.location;
  if (
    loc &&
    typeof loc.lat === "number" &&
    typeof loc.lon === "number" &&
    Number.isFinite(loc.lat) &&
    Number.isFinite(loc.lon) &&
    loc.lat >= -90 &&
    loc.lat <= 90 &&
    loc.lon >= -180 &&
    loc.lon <= 180
  ) {
    const rawHeading = loc.trueTrack?.deg;
    livePosition = {
      lat: loc.lat,
      lon: loc.lon,
      altitudeFt: extractAltitudeFt(loc),
      groundSpeedKts: extractGroundSpeedKts(loc),
      headingDeg:
        typeof rawHeading === "number" && Number.isFinite(rawHeading)
          ? Math.round(((rawHeading % 360) + 360) % 360)
          : 0,
      verticalRateFpm:
        typeof loc.vsiFpm === "number" && Number.isFinite(loc.vsiFpm)
          ? Math.round(loc.vsiFpm)
          : 0,
      updatedAtUtc:
        parseAeroDataBoxIsoString(loc.reportedAtUtc) ?? new Date(nowMs).toISOString(),
      source: "aerodatabox",
      ...(icao24 ? { icao24 } : {}),
    };
  }

  return {
    id: `adb-${flightNumber.toLowerCase()}-${nowMs}`,
    flightNumber,
    callsign: rawCallSign || flightNumber,
    airline: item.airline?.name?.trim() || "Commercial Airline",
    aircraft: item.aircraft?.model?.trim() || "Commercial Aircraft",
    registration,
    ...(icao24 ? { icao24 } : {}),
    originIata,
    destinationIata,
    originTimezone,
    destinationTimezone,
    originAirport: options.originAirport ?? undefined,
    destinationAirport: options.destinationAirport ?? undefined,
    flightDate: extractAeroDataBoxFlightDate(item) ?? undefined,
    scheduledDepartureUtc,
    scheduledArrivalUtc,
    estimatedDepartureUtc,
    estimatedArrivalUtc,
    departureTerminal: formatTerminal(item.departure?.terminal),
    departureGate: item.departure?.gate?.trim() || "TBD",
    arrivalTerminal: formatTerminal(item.arrival?.terminal),
    arrivalGate: item.arrival?.gate?.trim() || "TBD",
    arrivalBaggage: normalizeBaggageBelt(item.arrival?.baggageBelt),
    status,
    delayMinutes,
    departureDelayMinutes: depDelay,
    arrivalDelayMinutes: estimatedArrivalUtc ? arrDelay : depDelay,
    cruiseAltitudeFt: livePosition?.altitudeFt || 37000,
    cruiseSpeedKts: livePosition?.groundSpeedKts || 480,
    livePosition,
    dataSource: "aerodatabox",
    lastUpdatedUtc: new Date(nowMs).toISOString(),
  };
}

/**
 * Parse an HTTP Retry-After header (delta-seconds or HTTP-date) into a cooldown in ms.
 */
export function parseRetryAfterMs(header: string | null, nowMs: number = Date.now()): number | null {
  const value = header?.trim() ?? "";
  if (!value) return null;
  if (/^\d+$/.test(value)) {
    const seconds = Number(value);
    return seconds > 0 ? seconds * 1000 : null;
  }
  const timestamp = Date.parse(value);
  if (Number.isFinite(timestamp) && timestamp > nowMs) {
    return timestamp - nowMs;
  }
  return null;
}

export function classifyAeroDataBoxError(
  rawMessage: string | undefined,
  httpStatus: number,
  rateLimitRemaining?: string | null
): { status: number; message: string; monthlyLimit?: boolean } {
  const detail = rawMessage?.trim();
  const lower = (detail ?? "").toLowerCase();

  if (httpStatus === 401 || httpStatus === 403) {
    if (lower.includes("not subscribed")) {
      return {
        status: 403,
        message:
          "Your RapidAPI key is not subscribed to AeroDataBox. Subscribe to AeroDataBox on RapidAPI and verify AERODATABOX_API_KEY.",
      };
    }
    return {
      status: httpStatus,
      message:
        detail ||
        "AeroDataBox rejected RapidAPI authorization. Verify AERODATABOX_API_KEY in your environment variables.",
    };
  }

  if (httpStatus === 429) {
    const remainingZero = rateLimitRemaining?.trim() === "0";
    const isMonthlyQuota =
      lower.includes("monthly") ||
      lower.includes("quota") ||
      lower.includes("plan") ||
      remainingZero;
    return {
      status: 429,
      monthlyLimit: isMonthlyQuota,
      message: isMonthlyQuota
        ? "AeroDataBox monthly RapidAPI quota reached."
        : detail || "AeroDataBox rate limit reached. Wait a moment and try again.",
    };
  }

  if (httpStatus === 400) {
    return {
      status: 400,
      message: detail || "AeroDataBox rejected the flight lookup parameters.",
    };
  }

  if (httpStatus === 451) {
    return {
      status: 451,
      message: detail || "Flight data is restricted for legal reasons (e.g. FAA LADD).",
    };
  }

  return {
    status: 502,
    message: detail || `AeroDataBox returned HTTP ${httpStatus}.`,
  };
}
