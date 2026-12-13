import type { FlightLeg, FlightStatus, LivePosition } from "./types";

const FLIGHT_IATA_PATTERN = /^[A-Z0-9]{2,3}\d{1,4}[A-Z]?$/;

export interface AviationStackFlightItem {
  flight_date?: string | null;
  flight_status?: string | null;
  departure?: {
    iata?: string | null;
    terminal?: string | null;
    gate?: string | null;
    delay?: number | null;
    scheduled?: string | null;
    estimated?: string | null;
  } | null;
  arrival?: {
    iata?: string | null;
    terminal?: string | null;
    gate?: string | null;
    delay?: number | null;
    scheduled?: string | null;
    estimated?: string | null;
  } | null;
  airline?: {
    name?: string | null;
    iata?: string | null;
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

/** Normalize and validate an IATA flight number (e.g., "ba 117" -> "BA117"). */
export function normalizeFlightIata(raw: string): string | null {
  const cleaned = raw.trim().toUpperCase().replace(/\s+/g, "");
  if (!FLIGHT_IATA_PATTERN.test(cleaned)) {
    return null;
  }
  return cleaned;
}

export function mapAviationStackStatus(raw?: string | null): FlightStatus {
  switch ((raw ?? "").toLowerCase()) {
    case "active":
      return "in_flight";
    case "landed":
      return "landed";
    case "cancelled":
      return "cancelled";
    case "incident":
    case "diverted":
      return "delayed";
    case "scheduled":
    default:
      return "scheduled";
  }
}

function parseIsoOrNull(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

/** Map a single AviationStack flight item into our internal FlightLeg model. */
export function mapAviationStackToLeg(
  item: AviationStackFlightItem,
  nowMs: number = Date.now()
): FlightLeg | null {
  const originIata = item.departure?.iata?.trim().toUpperCase();
  const destinationIata = item.arrival?.iata?.trim().toUpperCase();

  if (!originIata || !destinationIata) {
    return null;
  }

  const scheduledDepartureUtc = parseIsoOrNull(item.departure?.scheduled);
  const scheduledArrivalUtc = parseIsoOrNull(item.arrival?.scheduled);
  if (!scheduledDepartureUtc || !scheduledArrivalUtc) {
    return null;
  }

  const estimatedDepartureUtc =
    parseIsoOrNull(item.departure?.estimated) ?? undefined;
  const estimatedArrivalUtc =
    parseIsoOrNull(item.arrival?.estimated) ?? undefined;

  const flightIata =
    item.flight?.iata?.trim().toUpperCase() ||
    `${item.airline?.iata ?? "FL"}${item.flight?.number ?? "000"}`;

  const delayMinutes = Math.max(
    0,
    Math.round(item.arrival?.delay ?? item.departure?.delay ?? 0)
  );

  const status = mapAviationStackStatus(item.flight_status);

  const liveLat = item.live?.latitude;
  const liveLon = item.live?.longitude;
  let livePosition: LivePosition | undefined;
  if (
    typeof liveLat === "number" &&
    typeof liveLon === "number" &&
    Number.isFinite(liveLat) &&
    Number.isFinite(liveLon)
  ) {
    livePosition = {
      lat: liveLat,
      lon: liveLon,
      altitudeFt:
        typeof item.live?.altitude === "number" && item.live.altitude > 0
          ? Math.round(item.live.altitude * 3.28084)
          : 0,
      groundSpeedKts:
        typeof item.live?.speed_horizontal === "number" &&
        item.live.speed_horizontal > 0
          ? Math.round(item.live.speed_horizontal * 0.539957)
          : 0,
      headingDeg:
        typeof item.live?.direction === "number"
          ? Math.round(item.live.direction)
          : 0,
      verticalRateFpm:
        typeof item.live?.speed_vertical === "number"
          ? Math.round(item.live.speed_vertical * 196.8504)
          : 0,
      updatedAtUtc:
        parseIsoOrNull(item.live?.updated) ?? new Date(nowMs).toISOString(),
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
    status,
    delayMinutes,
    cruiseAltitudeFt: livePosition?.altitudeFt || 37000,
    cruiseSpeedKts: livePosition?.groundSpeedKts || 480,
    livePosition,
    lastUpdatedUtc: new Date(nowMs).toISOString(),
  };
}
