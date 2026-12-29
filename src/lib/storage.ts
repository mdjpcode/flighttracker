import { normalizeBaggageBelt, normalizeFlightDate } from "./aviationStack";
import { normalizeRegistration } from "./inboundHelpers";
import type { Airport, FlightLeg, FlightStatus, Journey, LivePosition } from "./types";

const VALID_STATUSES = new Set<FlightStatus>([
  "scheduled",
  "boarding",
  "in_flight",
  "landed",
  "delayed",
  "diverted",
  "incident",
  "cancelled",
]);

export function isValidIsoTimestamp(raw: unknown): raw is string {
  if (typeof raw !== "string" || !raw.trim()) return false;
  const parsed = new Date(raw);
  return !Number.isNaN(parsed.getTime());
}

function sanitizeAirport(raw: unknown): Airport | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.iata !== "string" ||
    typeof obj.icao !== "string" ||
    typeof obj.lat !== "number" ||
    typeof obj.lon !== "number" ||
    !Number.isFinite(obj.lat) ||
    !Number.isFinite(obj.lon) ||
    obj.lat < -90 ||
    obj.lat > 90 ||
    obj.lon < -180 ||
    obj.lon > 180
  ) {
    return undefined;
  }

  return {
    iata: obj.iata.trim().toUpperCase(),
    icao: obj.icao.trim().toUpperCase(),
    name: typeof obj.name === "string" ? obj.name : obj.iata,
    city: typeof obj.city === "string" ? obj.city : obj.iata,
    country: typeof obj.country === "string" ? obj.country : "Unknown",
    countryCode: typeof obj.countryCode === "string" ? obj.countryCode : undefined,
    timezone: typeof obj.timezone === "string" ? obj.timezone : undefined,
    lat: obj.lat,
    lon: obj.lon,
    elevationFt:
      typeof obj.elevationFt === "number" && Number.isFinite(obj.elevationFt)
        ? obj.elevationFt
        : 0,
    defaultMctMinutes:
      typeof obj.defaultMctMinutes === "number" && Number.isFinite(obj.defaultMctMinutes)
        ? Math.max(15, obj.defaultMctMinutes)
        : 60,
    terminalChangeExtraMinutes:
      typeof obj.terminalChangeExtraMinutes === "number" &&
      Number.isFinite(obj.terminalChangeExtraMinutes)
        ? Math.max(0, obj.terminalChangeExtraMinutes)
        : 20,
    internationalExtraMinutes:
      typeof obj.internationalExtraMinutes === "number" &&
      Number.isFinite(obj.internationalExtraMinutes)
        ? Math.max(0, obj.internationalExtraMinutes)
        : 20,
    transferNote:
      typeof obj.transferNote === "string"
        ? obj.transferNote
        : "Inter-terminal transfer",
  };
}

function sanitizeLivePosition(raw: unknown): LivePosition | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.lat !== "number" ||
    typeof obj.lon !== "number" ||
    !Number.isFinite(obj.lat) ||
    !Number.isFinite(obj.lon) ||
    obj.lat < -90 ||
    obj.lat > 90 ||
    obj.lon < -180 ||
    obj.lon > 180
  ) {
    return undefined;
  }

  const validPositionSources = new Set(["aviationstack", "airlabs", "adsb.lol"]);
  const rawSource = typeof obj.source === "string" ? obj.source : undefined;

  return {
    lat: obj.lat,
    lon: obj.lon,
    altitudeFt:
      typeof obj.altitudeFt === "number" && Number.isFinite(obj.altitudeFt)
        ? Math.max(0, obj.altitudeFt)
        : 0,
    groundSpeedKts:
      typeof obj.groundSpeedKts === "number" && Number.isFinite(obj.groundSpeedKts)
        ? Math.max(0, obj.groundSpeedKts)
        : 0,
    headingDeg:
      typeof obj.headingDeg === "number" && Number.isFinite(obj.headingDeg)
        ? ((obj.headingDeg % 360) + 360) % 360
        : 0,
    verticalRateFpm:
      typeof obj.verticalRateFpm === "number" && Number.isFinite(obj.verticalRateFpm)
        ? obj.verticalRateFpm
        : 0,
    updatedAtUtc: isValidIsoTimestamp(obj.updatedAtUtc)
      ? new Date(obj.updatedAtUtc).toISOString()
      : new Date().toISOString(),
    source:
      rawSource && validPositionSources.has(rawSource)
        ? (rawSource as LivePosition["source"])
        : undefined,
    icao24:
      typeof obj.icao24 === "string" && /^[0-9a-f]{6}$/i.test(obj.icao24.trim())
        ? obj.icao24.trim().toUpperCase()
        : undefined,
  };
}

function sanitizeLeg(raw: unknown): FlightLeg | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;

  if (
    typeof obj.id !== "string" ||
    !obj.id.trim() ||
    typeof obj.flightNumber !== "string" ||
    !obj.flightNumber.trim() ||
    typeof obj.originIata !== "string" ||
    !obj.originIata.trim() ||
    typeof obj.destinationIata !== "string" ||
    !obj.destinationIata.trim() ||
    !isValidIsoTimestamp(obj.scheduledDepartureUtc) ||
    !isValidIsoTimestamp(obj.scheduledArrivalUtc)
  ) {
    return null;
  }

  const statusRaw = typeof obj.status === "string" ? (obj.status as FlightStatus) : "scheduled";
  const status: FlightStatus = VALID_STATUSES.has(statusRaw) ? statusRaw : "scheduled";
  const rawDataSource = typeof obj.dataSource === "string" ? obj.dataSource : undefined;

  return {
    id: obj.id,
    flightNumber: obj.flightNumber.trim().toUpperCase(),
    callsign: typeof obj.callsign === "string" ? obj.callsign : obj.flightNumber,
    airline: typeof obj.airline === "string" ? obj.airline : "Commercial Airline",
    aircraft: typeof obj.aircraft === "string" ? obj.aircraft : "Commercial Aircraft",
    registration: typeof obj.registration === "string" ? obj.registration : "N/A",
    manualRegistration: normalizeRegistration(
      typeof obj.manualRegistration === "string" ? obj.manualRegistration : undefined
    ),
    icao24:
      typeof obj.icao24 === "string" && /^[0-9a-f]{6}$/i.test(obj.icao24.trim())
        ? obj.icao24.trim().toUpperCase()
        : undefined,
    originIata: obj.originIata.trim().toUpperCase(),
    destinationIata: obj.destinationIata.trim().toUpperCase(),
    originTimezone:
      typeof obj.originTimezone === "string" ? obj.originTimezone : undefined,
    destinationTimezone:
      typeof obj.destinationTimezone === "string" ? obj.destinationTimezone : undefined,
    originAirport: sanitizeAirport(obj.originAirport),
    destinationAirport: sanitizeAirport(obj.destinationAirport),
    flightDate:
      typeof obj.flightDate === "string"
        ? (normalizeFlightDate(obj.flightDate) ?? undefined)
        : undefined,
    scheduledDepartureUtc: new Date(obj.scheduledDepartureUtc).toISOString(),
    scheduledArrivalUtc: new Date(obj.scheduledArrivalUtc).toISOString(),
    estimatedDepartureUtc: isValidIsoTimestamp(obj.estimatedDepartureUtc)
      ? new Date(obj.estimatedDepartureUtc).toISOString()
      : undefined,
    estimatedArrivalUtc: isValidIsoTimestamp(obj.estimatedArrivalUtc)
      ? new Date(obj.estimatedArrivalUtc).toISOString()
      : undefined,
    departureTerminal:
      typeof obj.departureTerminal === "string" ? obj.departureTerminal : "Terminal TBD",
    departureGate: typeof obj.departureGate === "string" ? obj.departureGate : "TBD",
    arrivalTerminal:
      typeof obj.arrivalTerminal === "string" ? obj.arrivalTerminal : "Terminal TBD",
    arrivalGate: typeof obj.arrivalGate === "string" ? obj.arrivalGate : "TBD",
    arrivalBaggage: normalizeBaggageBelt(
      typeof obj.arrivalBaggage === "string" ? obj.arrivalBaggage : undefined
    ),
    status,
    departureDelayMinutes: typeof obj.departureDelayMinutes === "number" && Number.isFinite(obj.departureDelayMinutes)
      ? Math.max(0, Math.round(obj.departureDelayMinutes)) : undefined,
    arrivalDelayMinutes: typeof obj.arrivalDelayMinutes === "number" && Number.isFinite(obj.arrivalDelayMinutes)
      ? Math.max(0, Math.round(obj.arrivalDelayMinutes)) : undefined,
    delayMinutes:
      typeof obj.delayMinutes === "number" && Number.isFinite(obj.delayMinutes)
        ? Math.max(0, Math.round(obj.delayMinutes))
        : 0,
    cruiseAltitudeFt:
      typeof obj.cruiseAltitudeFt === "number" &&
      Number.isFinite(obj.cruiseAltitudeFt) &&
      obj.cruiseAltitudeFt > 0
        ? obj.cruiseAltitudeFt
        : 37000,
    cruiseSpeedKts:
      typeof obj.cruiseSpeedKts === "number" &&
      Number.isFinite(obj.cruiseSpeedKts) &&
      obj.cruiseSpeedKts > 0
        ? obj.cruiseSpeedKts
        : 480,
    livePosition: sanitizeLivePosition(obj.livePosition),
    statusDetail: obj.statusDetail === "gate_closed" || obj.statusDetail === "possible_cancellation"
      ? obj.statusDetail : undefined,
    pendingLiveLookup: obj.pendingLiveLookup === true || undefined,
    dataSource:
      rawDataSource === "aviationstack" || rawDataSource === "airlabs" || rawDataSource === "aerodatabox"
        ? rawDataSource
        : undefined,
    lastUpdatedUtc: isValidIsoTimestamp(obj.lastUpdatedUtc)
      ? new Date(obj.lastUpdatedUtc).toISOString()
      : undefined,
  };
}

/**
 * Validate and sanitize persisted journeys loaded from localStorage so corrupted
 * or outdated schemas never crash the app.
 */
export function sanitizeSavedJourneys(raw: unknown): Journey[] {
  if (!Array.isArray(raw)) return [];
  const journeys: Journey[] = [];

  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj.id !== "string" || !obj.id.trim() || !Array.isArray(obj.legs)) {
      continue;
    }

    const legs = obj.legs
      .map(sanitizeLeg)
      .filter((leg): leg is FlightLeg => leg !== null);
    if (legs.length === 0) continue;

    const travelerName =
      typeof obj.travelerName === "string" && obj.travelerName.trim()
        ? obj.travelerName.trim()
        : "Tracked";
    const routeCodes = [legs[0].originIata, ...legs.map((l) => l.destinationIata)];
    const travelDate =
      typeof obj.travelDate === "string"
        ? (normalizeFlightDate(obj.travelDate) ?? undefined)
        : undefined;

    journeys.push({
      id: obj.id,
      travelerName,
      title:
        typeof obj.title === "string" && obj.title.trim()
          ? obj.title.trim()
          : `${travelerName}'s Journey`,
      subtitle:
        typeof obj.subtitle === "string" && obj.subtitle.trim()
          ? obj.subtitle.trim()
          : routeCodes.join(" → "),
      ...(travelDate ? { travelDate } : {}),
      legs,
    });
  }

  return journeys;
}
