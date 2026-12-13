import type { FlightLeg, FlightStatus } from "./types";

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
    altitude?: number | null;
    speed_horizontal?: number | null;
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

function safeIsoOrFallback(raw: string | null | undefined, fallbackMs: number): string {
  if (raw) {
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }
  return new Date(fallbackMs).toISOString();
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

  const flightIata =
    item.flight?.iata?.trim().toUpperCase() ||
    `${item.airline?.iata ?? "FL"}${item.flight?.number ?? "000"}`;

  const scheduledDepartureUtc = safeIsoOrFallback(
    item.departure?.scheduled,
    nowMs - 60 * 60_000
  );
  const scheduledArrivalUtc = safeIsoOrFallback(
    item.arrival?.scheduled,
    nowMs + 180 * 60_000
  );

  const delayMinutes = Math.max(
    0,
    Math.round(item.arrival?.delay ?? item.departure?.delay ?? 0)
  );

  const status = mapAviationStackStatus(item.flight_status);

  // Estimate progress from scheduled times if active
  const depMs = new Date(scheduledDepartureUtc).getTime();
  const arrMs = new Date(scheduledArrivalUtc).getTime();
  let baseProgress = 0;
  if (status === "landed") {
    baseProgress = 1;
  } else if (status === "in_flight" && arrMs > depMs) {
    baseProgress = Math.min(0.95, Math.max(0.08, (nowMs - depMs) / (arrMs - depMs)));
  }

  const liveAltFt =
    typeof item.live?.altitude === "number" && item.live.altitude > 0
      ? Math.round(item.live.altitude * 3.28084)
      : 37000;
  const liveSpeedKts =
    typeof item.live?.speed_horizontal === "number" && item.live.speed_horizontal > 0
      ? Math.round(item.live.speed_horizontal * 0.539957)
      : 480;

  return {
    id: `as-${flightIata.toLowerCase()}-${nowMs}`,
    flightNumber: flightIata,
    callsign: item.flight?.icao?.trim().toUpperCase() || flightIata,
    airline: item.airline?.name?.trim() || "Commercial Airline",
    aircraft: item.aircraft?.iata?.trim() || item.aircraft?.icao?.trim() || "Commercial Jet",
    registration: item.aircraft?.registration?.trim() || "N/A",
    originIata,
    destinationIata,
    scheduledDepartureUtc,
    scheduledArrivalUtc,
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
    baseProgress,
    cruiseAltitudeFt: liveAltFt,
    cruiseSpeedKts: liveSpeedKts,
  };
}
