import {
  normalizeBaggageBelt,
  normalizeFlightDate,
  parseAviationStackTimeToUtc,
  type MapFlightOptions,
} from "./aviationStack";
import { airportDate } from "./journeySetup";
import type { FlightLeg, FlightStatus, LivePosition } from "./types";

/**
 * AirLabs `/api/v9/flight` response item (verified against airlabs.co/docs/flight).
 * Note: Free plans omit some fields (`dep_time_utc`, `arr_time_utc`, gates, terminals,
 * `alt`, `speed`, `reg_number`, delays), so every field is treated as optional.
 */
export interface AirLabsFlightItem {
  hex?: string | null;
  reg_number?: string | null;
  aircraft_icao?: string | null;
  flag?: string | null;
  lat?: number | null;
  lng?: number | null;
  alt?: number | null;
  dir?: number | null;
  speed?: number | null;
  v_speed?: number | null;
  squawk?: string | null;
  airline_icao?: string | null;
  airline_iata?: string | null;
  flight_number?: string | null;
  flight_icao?: string | null;
  flight_iata?: string | null;
  dep_icao?: string | null;
  dep_iata?: string | null;
  dep_terminal?: string | null;
  dep_gate?: string | null;
  dep_time?: string | null;
  dep_time_ts?: number | null;
  dep_time_utc?: string | null;
  dep_estimated?: string | null;
  dep_estimated_ts?: number | null;
  dep_estimated_utc?: string | null;
  arr_icao?: string | null;
  arr_iata?: string | null;
  arr_terminal?: string | null;
  arr_gate?: string | null;
  arr_baggage?: string | null;
  arr_time?: string | null;
  arr_time_ts?: number | null;
  arr_time_utc?: string | null;
  arr_estimated?: string | null;
  arr_estimated_ts?: number | null;
  arr_estimated_utc?: string | null;
  duration?: number | null;
  delayed?: number | null;
  dep_delayed?: number | null;
  arr_delayed?: number | null;
  updated?: number | null;
  status?: string | null;
  model?: string | null;
  manufacturer?: string | null;
}

export function mapAirLabsStatus(raw?: string | null): FlightStatus {
  switch ((raw ?? "").toLowerCase()) {
    case "en-route":
    case "active":
      return "in_flight";
    case "landed":
      return "landed";
    case "cancelled":
    case "canceled":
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

function parseAirLabsTimeToUtc(
  utcStr: string | null | undefined,
  unixSeconds: number | null | undefined,
  localWallTime: string | null | undefined,
  ianaTimezone?: string | null
): string | null {
  if (typeof unixSeconds === "number" && Number.isFinite(unixSeconds) && unixSeconds > 0) {
    return new Date(unixSeconds * 1000).toISOString();
  }

  if (utcStr && typeof utcStr === "string" && utcStr.trim()) {
    const normalized = utcStr.trim().replace(" ", "T");
    const withZone = /Z$|[+-]\d{2}:?\d{2}$/i.test(normalized)
      ? normalized
      : `${normalized}Z`;
    const parsed = new Date(withZone);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }

  if (localWallTime && typeof localWallTime === "string" && localWallTime.trim()) {
    const normalized = localWallTime.trim().replace(" ", "T");
    return parseAviationStackTimeToUtc(normalized, ianaTimezone);
  }

  return null;
}

export function classifyAirLabsError(
  errorCode: string | undefined,
  rawMessage: string | undefined,
  httpStatus: number
): { status: number; message: string } {
  const code = (errorCode ?? "").toLowerCase();
  const detail = rawMessage?.trim();

  if (
    code === "wrong_api_key" ||
    code === "unknown_api_key" ||
    code === "expired_api_key" ||
    httpStatus === 401
  ) {
    return {
      status: 401,
      message:
        "AirLabs API key is invalid or expired. Check AIRLABS_API_KEY in your environment variables.",
    };
  }

  if (code === "not_found" || httpStatus === 404) {
    return {
      status: 404,
      message: detail || "Flight not found in AirLabs.",
    };
  }

  if (
    code === "rate_limit_exceeded" ||
    code === "month_limit_exceeded" ||
    code === "minute_limit_exceeded" ||
    httpStatus === 429
  ) {
    return {
      status: 429,
      message: detail || "AirLabs request quota or rate limit reached.",
    };
  }

  if (httpStatus === 403 || code === "forbidden") {
    return {
      status: 403,
      message: detail || "AirLabs rejected authorization for this endpoint.",
    };
  }

  return {
    status: 502,
    message: detail || `AirLabs returned HTTP ${httpStatus}${code ? ` (${code})` : ""}.`,
  };
}

/** Map an AirLabs `/api/v9/flight` response object into our internal FlightLeg model. */
export function mapAirLabsToLeg(
  item: AirLabsFlightItem,
  options: MapFlightOptions = {}
): FlightLeg | null {
  const nowMs = options.nowMs ?? Date.now();
  const originIata = item.dep_iata?.trim().toUpperCase();
  const destinationIata = item.arr_iata?.trim().toUpperCase();
  if (!originIata || !destinationIata) {
    return null;
  }

  const originTimezone = options.originAirport?.timezone || undefined;
  const destinationTimezone = options.destinationAirport?.timezone || undefined;

  const scheduledDepartureUtc =
    parseAirLabsTimeToUtc(
      item.dep_time_utc,
      item.dep_time_ts,
      item.dep_time,
      originTimezone
    ) ??
    parseAirLabsTimeToUtc(
      item.dep_estimated_utc,
      item.dep_estimated_ts,
      item.dep_estimated,
      originTimezone
    );

  const scheduledArrivalUtc =
    parseAirLabsTimeToUtc(
      item.arr_time_utc,
      item.arr_time_ts,
      item.arr_time,
      destinationTimezone
    ) ??
    parseAirLabsTimeToUtc(
      item.arr_estimated_utc,
      item.arr_estimated_ts,
      item.arr_estimated,
      destinationTimezone
    );

  if (!scheduledDepartureUtc || !scheduledArrivalUtc) {
    return null;
  }

  const estimatedDepartureUtc =
    parseAirLabsTimeToUtc(
      item.dep_estimated_utc,
      item.dep_estimated_ts,
      item.dep_estimated,
      originTimezone
    ) ?? undefined;

  const estimatedArrivalUtc =
    parseAirLabsTimeToUtc(
      item.arr_estimated_utc,
      item.arr_estimated_ts,
      item.arr_estimated,
      destinationTimezone
    ) ?? undefined;

  const flightIata =
    item.flight_iata?.trim().toUpperCase() ||
    item.flight_icao?.trim().toUpperCase() ||
    `${item.airline_iata ?? "FL"}${item.flight_number ?? "000"}`;

  const depDelay =
    typeof item.dep_delayed === "number" && Number.isFinite(item.dep_delayed)
      ? Math.max(0, Math.round(item.dep_delayed))
      : 0;
  const arrDelay =
    typeof item.arr_delayed === "number" && Number.isFinite(item.arr_delayed)
      ? Math.max(0, Math.round(item.arr_delayed))
      : 0;
  const legacyDelay =
    typeof item.delayed === "number" && Number.isFinite(item.delayed)
      ? Math.max(0, Math.round(item.delayed))
      : 0;
  const delayMinutes = Math.max(depDelay, arrDelay, legacyDelay);

  const status = mapAirLabsStatus(item.status);
  const icao24 =
    typeof item.hex === "string" && /^[0-9a-f]{6}$/i.test(item.hex.trim())
      ? item.hex.trim().toUpperCase()
      : undefined;

  let livePosition: LivePosition | undefined;
  if (
    typeof item.lat === "number" &&
    typeof item.lng === "number" &&
    Number.isFinite(item.lat) &&
    Number.isFinite(item.lng) &&
    item.lat >= -90 &&
    item.lat <= 90 &&
    item.lng >= -180 &&
    item.lng <= 180
  ) {
    // AirLabs reports alt in meters, speed in km/h, dir in degrees, v_speed in m/s.
    livePosition = {
      lat: item.lat,
      lon: item.lng,
      altitudeFt:
        typeof item.alt === "number" && Number.isFinite(item.alt) && item.alt > 0
          ? Math.round(item.alt * 3.28084)
          : 0,
      groundSpeedKts:
        typeof item.speed === "number" && Number.isFinite(item.speed) && item.speed > 0
          ? Math.round(item.speed * 0.539957)
          : 0,
      headingDeg:
        typeof item.dir === "number" && Number.isFinite(item.dir)
          ? Math.round(((item.dir % 360) + 360) % 360)
          : 0,
      verticalRateFpm:
        typeof item.v_speed === "number" && Number.isFinite(item.v_speed)
          ? Math.round(item.v_speed * 196.8504)
          : 0,
      updatedAtUtc:
        typeof item.updated === "number" && Number.isFinite(item.updated) && item.updated > 0
          ? new Date(item.updated * 1000).toISOString()
          : new Date(nowMs).toISOString(),
      source: "airlabs",
      icao24,
    };
  }

  const aircraftLabel =
    item.model?.trim() ||
    item.aircraft_icao?.trim() ||
    (item.manufacturer?.trim() ? `${item.manufacturer.trim()} Aircraft` : "Commercial Aircraft");

  const localDepDate =
    normalizeFlightDate(item.dep_time?.slice(0, 10)) ??
    airportDate(scheduledDepartureUtc, originTimezone) ??
    scheduledDepartureUtc.slice(0, 10);

  return {
    id: `al-${flightIata.toLowerCase()}-${nowMs}`,
    flightNumber: flightIata,
    callsign: item.flight_icao?.trim().toUpperCase() || flightIata,
    airline: item.airline_iata?.trim().toUpperCase() || item.airline_icao?.trim().toUpperCase() || "Commercial Airline",
    aircraft: aircraftLabel,
    registration: item.reg_number?.trim().toUpperCase() || "N/A",
    icao24,
    originIata,
    destinationIata,
    originTimezone,
    destinationTimezone,
    originAirport: options.originAirport ?? undefined,
    destinationAirport: options.destinationAirport ?? undefined,
    flightDate: localDepDate,
    scheduledDepartureUtc,
    scheduledArrivalUtc,
    estimatedDepartureUtc,
    estimatedArrivalUtc,
    departureTerminal: item.dep_terminal?.trim()
      ? `Terminal ${item.dep_terminal.trim()}`
      : "Terminal TBD",
    departureGate: item.dep_gate?.trim() || "TBD",
    arrivalTerminal: item.arr_terminal?.trim()
      ? `Terminal ${item.arr_terminal.trim()}`
      : "Terminal TBD",
    arrivalGate: item.arr_gate?.trim() || "TBD",
    arrivalBaggage: normalizeBaggageBelt(item.arr_baggage),
    status,
    delayMinutes,
    departureDelayMinutes: item.dep_delayed == null ? legacyDelay : depDelay,
    arrivalDelayMinutes: item.arr_delayed == null ? Math.max(depDelay, legacyDelay) : arrDelay,
    cruiseAltitudeFt: livePosition?.altitudeFt || 37000,
    cruiseSpeedKts: livePosition?.groundSpeedKts || 480,
    livePosition,
    dataSource: "airlabs",
    lastUpdatedUtc: new Date(nowMs).toISOString(),
  };
}
