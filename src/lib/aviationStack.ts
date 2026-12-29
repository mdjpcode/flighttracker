import type { Airport, FlightLeg, FlightStatus, LivePosition } from "./types";

const FLIGHT_CODE_PATTERN = /^[A-Z0-9]{2,3}\d{1,4}[A-Z]?$/;
const ICAO_AIRLINE_PATTERN = /^[A-Z]{3}\d{1,4}[A-Z]?$/;
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Validate and normalize a YYYY-MM-DD calendar date string (rejects invalid dates like 2026-02-31).
 */
export function normalizeFlightDate(raw?: string | null): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  const match = trimmed.match(ISO_DATE_PATTERN);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }

  return trimmed;
}

/**
 * Extract the departure-local YYYY-MM-DD date from an AviationStack flight record.
 */
export function extractAviationStackFlightDate(
  item: AviationStackFlightItem
): string | null {
  const candidates = [
    item.flight_date,
    item.departure?.scheduled?.slice(0, 10),
    item.departure?.estimated?.slice(0, 10),
    item.departure?.actual?.slice(0, 10),
  ];
  for (const candidate of candidates) {
    const normalized = normalizeFlightDate(candidate);
    if (normalized) return normalized;
  }
  return null;
}

export interface ParsedFlightQuery {
  param: "flight_iata" | "flight_icao";
  value: string;
  normalized: string;
}

export interface AviationStackFlightItem {
  flight_date?: string | null;
  flight_status?: string | null;
  departure?: {
    iata?: string | null;
    icao?: string | null;
    timezone?: string | null;
    terminal?: string | null;
    gate?: string | null;
    delay?: number | null;
    scheduled?: string | null;
    estimated?: string | null;
    actual?: string | null;
  } | null;
  arrival?: {
    iata?: string | null;
    icao?: string | null;
    timezone?: string | null;
    terminal?: string | null;
    gate?: string | null;
    baggage?: string | null;
    delay?: number | null;
    scheduled?: string | null;
    estimated?: string | null;
    actual?: string | null;
  } | null;
  airline?: {
    name?: string | null;
    iata?: string | null;
    icao?: string | null;
  } | null;
  flight?: {
    number?: string | null;
    iata?: string | null;
    icao?: string | null;
  } | null;
  aircraft?: {
    registration?: string | null;
    iata?: string | null;
    icao?: string | null;
  } | null;
  live?: {
    updated?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    altitude?: number | null;
    direction?: number | null;
    speed_horizontal?: number | null;
    speed_vertical?: number | null;
    is_ground?: boolean | null;
  } | null;
}

const UNKNOWN_BAGGAGE_VALUES = new Set([
  "",
  "TBD",
  "N/A",
  "NA",
  "-",
  "--",
  "?",
  "UNKNOWN",
  "NULL",
  "NONE",
]);

/**
 * Normalize a provider-supplied baggage reclaim belt/carousel identifier
 * (e.g. "Belt 4", " Carousel A10 ", "12") and drop empty/placeholder strings.
 */
export function normalizeBaggageBelt(raw?: string | null): string | undefined {
  if (typeof raw !== "string") return undefined;
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/^(?:BAGGAGE\s+|RECLAIM\s+|CAROUSEL\s+|BELT\s+|#)+/i, "")
    .replace(/\s+/g, " ")
    .trim();

  if (UNKNOWN_BAGGAGE_VALUES.has(cleaned)) return undefined;
  if (!/^[A-Z0-9][A-Z0-9 -]{0,11}$/.test(cleaned)) return undefined;
  return cleaned;
}

/** Normalize and validate an IATA flight number (e.g., "ba 117" -> "BA117"). */
export function normalizeFlightIata(raw: string): string | null {
  const cleaned = raw.trim().toUpperCase().replace(/[\s-]+/g, "");
  if (!FLIGHT_CODE_PATTERN.test(cleaned)) {
    return null;
  }
  return cleaned;
}

/**
 * Parse a user-entered flight number into the right AviationStack query param.
 * - 3-letter airline codes like BAW117, EZY801, RYR123 -> `flight_icao`
 * - 2-char IATA codes like BA117, U2801, AA1 -> `flight_iata`
 * Leading zeros in the numeric portion (e.g., BA0117) are trimmed to BA117.
 */
export function parseFlightQuery(raw: string): ParsedFlightQuery | null {
  const cleaned = normalizeFlightIata(raw);
  if (!cleaned) return null;

  const isIcao = ICAO_AIRLINE_PATTERN.test(cleaned);
  const match = cleaned.match(/^([A-Z0-9]{2,3}?)0*(\d+[A-Z]?)$/);
  const compact = match ? `${match[1]}${match[2]}` : cleaned;

  return {
    param: isIcao ? "flight_icao" : "flight_iata",
    value: compact,
    normalized: compact,
  };
}

export function mapAviationStackStatus(raw?: string | null): FlightStatus {
  switch ((raw ?? "").toLowerCase()) {
    case "active":
      return "in_flight";
    case "landed":
      return "landed";
    case "cancelled":
      return "cancelled";
    case "incident": return "incident";
    case "diverted": return "diverted";
    case "delayed":
      return "delayed";
    case "scheduled":
    default:
      return "scheduled";
  }
}

/**
 * Compute UTC offset in minutes for an IANA timezone at a given UTC instant.
 * Positive values mean ahead of UTC (e.g. Europe/Paris CEST = +120, America/New_York EST = -300).
 */
function getTimezoneOffsetMinutes(utcMs: number, timeZone: string): number | null {
  try {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    const parts = formatter.formatToParts(new Date(utcMs));
    const lookup: Record<string, number> = {};
    for (const part of parts) {
      if (part.type !== "literal") {
        lookup[part.type] = Number(part.value);
      }
    }
    if (!Number.isFinite(lookup.year) || !Number.isFinite(lookup.month)) {
      return null;
    }
    const localAsUtcMs = Date.UTC(
      lookup.year,
      lookup.month - 1,
      lookup.day,
      lookup.hour === 24 ? 0 : lookup.hour,
      lookup.minute,
      lookup.second
    );
    return Math.round((localAsUtcMs - utcMs) / 60_000);
  } catch {
    return null;
  }
}

/**
 * AviationStack returns departure/arrival timestamps as AIRPORT LOCAL wall-clock
 * time with a misleading `+00:00` suffix (e.g., JFK 14:30 EST -> "14:30:00+00:00").
 * When an IANA timezone is known, convert that wall-clock time to true UTC using
 * a two-pass DST-safe offset lookup.
 */
export function parseAviationStackTimeToUtc(
  raw: string | null | undefined,
  ianaTimezone?: string | null
): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const wallMatch = trimmed.match(
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/
  );
  const hasRealOffset =
    /[+-](?!00:00)\d{2}:\d{2}$/.test(trimmed) || /[+-](?!0000)\d{4}$/.test(trimmed);

  if (wallMatch && ianaTimezone && !hasRealOffset) {
    const [, y, m, d, hh, mm, ss] = wallMatch;
    const naiveUtcMs = Date.UTC(
      Number(y),
      Number(m) - 1,
      Number(d),
      Number(hh),
      Number(mm),
      Number(ss ?? "0")
    );
    const firstOffset = getTimezoneOffsetMinutes(naiveUtcMs, ianaTimezone);
    if (firstOffset !== null) {
      const approxUtcMs = naiveUtcMs - firstOffset * 60_000;
      const secondOffset =
        getTimezoneOffsetMinutes(approxUtcMs, ianaTimezone) ?? firstOffset;
      return new Date(naiveUtcMs - secondOffset * 60_000).toISOString();
    }
  }

  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

export function classifyAviationStackError(
  errorCode: string | undefined,
  rawMessage: string | undefined,
  httpStatus: number
): { status: number; message: string } {
  const code = (errorCode ?? "").toLowerCase();
  const detail = rawMessage?.trim();

  switch (code) {
    case "invalid_access_key":
    case "missing_access_key":
    case "inactive_user":
      return {
        status: 401,
        message:
          "AviationStack API key is invalid or inactive. Check AVIATIONSTACK_API_KEY in your environment variables.",
      };
    case "https_access_restricted":
      return {
        status: 403,
        message:
          "Your AviationStack key does not permit HTTPS requests. Upgrade your plan or reissue a free-tier key that supports HTTPS.",
      };
    case "function_access_restricted":
      return {
        status: 403,
        message:
          "Your current AviationStack subscription plan does not support this query parameter.",
      };
    case "usage_limit_reached":
      return {
        status: 429,
        message:
          "AviationStack monthly request limit reached (free tier allows 100 requests/month).",
      };
    case "rate_limit_reached":
      return {
        status: 429,
        message: "AviationStack rate limit reached. Wait a moment and try again.",
      };
    case "validation_error":
      return {
        status: 400,
        message: detail || "AviationStack rejected the flight lookup parameters.",
      };
    default:
      if (httpStatus === 401 || httpStatus === 403) {
        return {
          status: httpStatus,
          message:
            detail || "AviationStack rejected authorization. Verify AVIATIONSTACK_API_KEY.",
        };
      }
      if (httpStatus === 429) {
        return {
          status: 429,
          message: detail || "AviationStack rate or quota limit reached.",
        };
      }
      return {
        status: 502,
        message:
          detail ||
          `AviationStack returned HTTP ${httpStatus}${code ? ` (${code})` : ""}.`,
      };
  }
}

export interface MapFlightOptions {
  nowMs?: number;
  originAirport?: Airport | null;
  destinationAirport?: Airport | null;
}

/** Map a single AviationStack flight item into our internal FlightLeg model. */
export function mapAviationStackToLeg(
  item: AviationStackFlightItem,
  nowMsOrOptions: number | MapFlightOptions = Date.now()
): FlightLeg | null {
  const options: MapFlightOptions =
    typeof nowMsOrOptions === "number"
      ? { nowMs: nowMsOrOptions }
      : nowMsOrOptions;
  const nowMs = options.nowMs ?? Date.now();

  const originIata = item.departure?.iata?.trim().toUpperCase();
  const destinationIata = item.arrival?.iata?.trim().toUpperCase();
  if (!originIata || !destinationIata) {
    return null;
  }

  const originTimezone =
    item.departure?.timezone?.trim() || options.originAirport?.timezone || undefined;
  const destinationTimezone =
    item.arrival?.timezone?.trim() || options.destinationAirport?.timezone || undefined;

  const scheduledDepartureUtc =
    parseAviationStackTimeToUtc(item.departure?.scheduled, originTimezone) ??
    parseAviationStackTimeToUtc(item.departure?.estimated, originTimezone) ??
    parseAviationStackTimeToUtc(item.departure?.actual, originTimezone);

  const scheduledArrivalUtc =
    parseAviationStackTimeToUtc(item.arrival?.scheduled, destinationTimezone) ??
    parseAviationStackTimeToUtc(item.arrival?.estimated, destinationTimezone) ??
    parseAviationStackTimeToUtc(item.arrival?.actual, destinationTimezone);

  if (!scheduledDepartureUtc || !scheduledArrivalUtc) {
    return null;
  }

  const estimatedDepartureUtc =
    parseAviationStackTimeToUtc(item.departure?.actual, originTimezone) ??
    parseAviationStackTimeToUtc(item.departure?.estimated, originTimezone) ??
    undefined;

  const estimatedArrivalUtc =
    parseAviationStackTimeToUtc(item.arrival?.actual, destinationTimezone) ??
    parseAviationStackTimeToUtc(item.arrival?.estimated, destinationTimezone) ??
    undefined;

  const flightIata =
    item.flight?.iata?.trim().toUpperCase() ||
    item.flight?.icao?.trim().toUpperCase() ||
    `${item.airline?.iata ?? "FL"}${item.flight?.number ?? "000"}`;

  const depDelay =
    typeof item.departure?.delay === "number" && Number.isFinite(item.departure.delay)
      ? Math.max(0, Math.round(item.departure.delay))
      : 0;
  const arrDelay =
    typeof item.arrival?.delay === "number" && Number.isFinite(item.arrival.delay)
      ? Math.max(0, Math.round(item.arrival.delay))
      : 0;
  const delayMinutes = Math.max(depDelay, arrDelay);

  const status = mapAviationStackStatus(item.flight_status);

  const liveLat = item.live?.latitude;
  const liveLon = item.live?.longitude;
  let livePosition: LivePosition | undefined;
  if (
    typeof liveLat === "number" &&
    typeof liveLon === "number" &&
    Number.isFinite(liveLat) &&
    Number.isFinite(liveLon) &&
    liveLat >= -90 &&
    liveLat <= 90 &&
    liveLon >= -180 &&
    liveLon <= 180
  ) {
    // AviationStack reports altitude in meters, speed_horizontal in km/h,
    // direction in degrees, and speed_vertical in m/s (ADS-B SI units).
    const rawAlt = item.live?.altitude;
    const rawSpeed = item.live?.speed_horizontal;
    const rawDir = item.live?.direction;
    const rawVrt = item.live?.speed_vertical;

    livePosition = {
      lat: liveLat,
      lon: liveLon,
      altitudeFt:
        typeof rawAlt === "number" && Number.isFinite(rawAlt) && rawAlt > 0
          ? Math.round(rawAlt * 3.28084)
          : 0,
      groundSpeedKts:
        typeof rawSpeed === "number" && Number.isFinite(rawSpeed) && rawSpeed > 0
          ? Math.round(rawSpeed * 0.539957)
          : 0,
      headingDeg:
        typeof rawDir === "number" && Number.isFinite(rawDir)
          ? Math.round(((rawDir % 360) + 360) % 360)
          : 0,
      verticalRateFpm:
        typeof rawVrt === "number" && Number.isFinite(rawVrt)
          ? Math.round(rawVrt * 196.8504)
          : 0,
      updatedAtUtc:
        parseAviationStackTimeToUtc(item.live?.updated) ??
        new Date(nowMs).toISOString(),
      source: "aviationstack",
    };
  }

  return {
    id: `as-${flightIata.toLowerCase()}-${nowMs}`,
    flightNumber: flightIata,
    callsign: item.flight?.icao?.trim().toUpperCase() || flightIata,
    airline: item.airline?.name?.trim() || "Commercial Airline",
    aircraft:
      item.aircraft?.iata?.trim() ||
      item.aircraft?.icao?.trim() ||
      "Commercial Aircraft",
    registration: item.aircraft?.registration?.trim() || "N/A",
    originIata,
    destinationIata,
    originTimezone,
    destinationTimezone,
    originAirport: options.originAirport ?? undefined,
    destinationAirport: options.destinationAirport ?? undefined,
    flightDate: extractAviationStackFlightDate(item) ?? undefined,
    scheduledDepartureUtc,
    scheduledArrivalUtc,
    estimatedDepartureUtc,
    estimatedArrivalUtc,
    departureTerminal: item.departure?.terminal?.trim()
      ? `Terminal ${item.departure.terminal.trim()}`
      : "Terminal TBD",
    departureGate: item.departure?.gate?.trim() || "TBD",
    arrivalTerminal: item.arrival?.terminal?.trim()
      ? `Terminal ${item.arrival.terminal.trim()}`
      : "Terminal TBD",
    arrivalGate: item.arrival?.gate?.trim() || "TBD",
    arrivalBaggage: normalizeBaggageBelt(item.arrival?.baggage),
    status,
    delayMinutes,
    departureDelayMinutes: item.departure?.actual ? 0 : depDelay,
    arrivalDelayMinutes: item.arrival?.actual ? 0 : (item.arrival?.delay == null ? depDelay : arrDelay),
    cruiseAltitudeFt: livePosition?.altitudeFt || 37000,
    cruiseSpeedKts: livePosition?.groundSpeedKts || 480,
    livePosition,
    dataSource: "aviationstack",
    lastUpdatedUtc: new Date(nowMs).toISOString(),
  };
}

/** Collect sorted unique YYYY-MM-DD departure dates present in valid candidate items. */
export function collectAvailableFlightDates(
  items: AviationStackFlightItem[]
): string[] {
  const dates = new Set<string>();
  for (const item of items) {
    if (!item?.departure?.iata || !item?.arrival?.iata) continue;
    const hasDepTime = Boolean(
      item.departure.scheduled || item.departure.estimated || item.departure.actual
    );
    const hasArrTime = Boolean(
      item.arrival.scheduled || item.arrival.estimated || item.arrival.actual
    );
    if (!hasDepTime || !hasArrTime) continue;
    const date = extractAviationStackFlightDate(item);
    if (date) dates.add(date);
  }
  return Array.from(dates).sort();
}

/**
 * Pick the most relevant flight instance when AviationStack returns multiple
 * records (yesterday's landed, today's active, tomorrow's scheduled, etc.).
 * When `targetDate` (YYYY-MM-DD) is provided, strictly filters to records matching
 * that departure-local date so an active flight from another day is never chosen by mistake.
 */
export function selectBestFlightCandidate(
  items: AviationStackFlightItem[],
  nowMs: number = Date.now(),
  targetDate?: string | null
): AviationStackFlightItem | null {
  const valid = items.filter((item) => {
    if (!item?.departure?.iata || !item?.arrival?.iata) return false;
    const hasDepTime = Boolean(
      item.departure.scheduled || item.departure.estimated || item.departure.actual
    );
    const hasArrTime = Boolean(
      item.arrival.scheduled || item.arrival.estimated || item.arrival.actual
    );
    return hasDepTime && hasArrTime;
  });

  if (valid.length === 0) return null;

  const normalizedTargetDate = targetDate ? normalizeFlightDate(targetDate) : null;
  const pool = normalizedTargetDate
    ? valid.filter((item) => extractAviationStackFlightDate(item) === normalizedTargetDate)
    : valid;

  if (pool.length === 0) return null;

  const statusRank = (item: AviationStackFlightItem): number => {
    switch ((item.flight_status ?? "").toLowerCase()) {
      case "active":
        return 0;
      case "incident":
      case "diverted":
        return 1;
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

  const timeDistance = (item: AviationStackFlightItem): number => {
    const depIso = parseAviationStackTimeToUtc(
      item.departure?.scheduled ?? item.departure?.estimated,
      item.departure?.timezone
    );
    if (!depIso) return Number.POSITIVE_INFINITY;
    return Math.abs(new Date(depIso).getTime() - nowMs);
  };

  return [...pool].sort((a, b) => {
    const rankDiff = statusRank(a) - statusRank(b);
    if (rankDiff !== 0) return rankDiff;

    const aHasLive = Boolean(
      typeof a.live?.latitude === "number" && typeof a.live?.longitude === "number"
    );
    const bHasLive = Boolean(
      typeof b.live?.latitude === "number" && typeof b.live?.longitude === "number"
    );
    if (aHasLive !== bHasLive) return aHasLive ? -1 : 1;

    return timeDistance(a) - timeDistance(b);
  })[0];
}
