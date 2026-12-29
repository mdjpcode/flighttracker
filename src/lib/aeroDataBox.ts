import { lookupAirportServer } from "./airportLookup";
import { normalizeBaggageBelt, normalizeFlightDate } from "./aviationStack";
import { fetchWithTimeout, safeReadJson } from "./http";
import type { FlightLeg, FlightStatus } from "./types";

interface Movement {
  airport?: { iata?: string; timeZone?: string };
  scheduledTime?: { utc?: string; local?: string };
  revisedTime?: { utc?: string };
  predictedTime?: { utc?: string };
  terminal?: string;
  gate?: string;
  baggageBelt?: string;
}

interface Flight {
  number?: string;
  callSign?: string;
  status?: string;
  airline?: { name?: string };
  aircraft?: { reg?: string; model?: string };
  departure?: Movement;
  arrival?: Movement;
}

const statuses: Record<string, FlightStatus> = {
  Expected: "scheduled", CheckIn: "scheduled", Boarding: "boarding", GateClosed: "boarding",
  Departed: "in_flight", EnRoute: "in_flight", Approaching: "in_flight",
  Arrived: "landed", Canceled: "cancelled", Diverted: "diverted", Delayed: "delayed",
};

function clean(value?: string) {
  return typeof value === "string" ? value.trim() : "";
}

function utc(raw?: string) {
  const value = clean(raw).replace(" ", "T");
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(value)) return undefined;
  const ms = Date.parse(/Z$|[+-]\d\d:?\d\d$/i.test(value) ? value : value + "Z");
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}

function movement(item?: Movement) {
  const iata = clean(item?.airport?.iata).toUpperCase();
  const scheduled = utc(item?.scheduledTime?.utc);
  if (!item || !scheduled || !/^[A-Z]{3}$/.test(iata)) return null;
  const estimated = utc(item.revisedTime?.utc) ?? utc(item.predictedTime?.utc);
  const terminal = clean(item.terminal);
  return {
    iata, scheduled, estimated,
    delay: estimated ? Math.max(0, Math.round((Date.parse(estimated) - Date.parse(scheduled)) / 60000)) : 0,
    zone: clean(item.airport?.timeZone),
    terminal: terminal ? "Terminal " + terminal : "Terminal TBD",
    gate: clean(item.gate) || "TBD",
  };
}

async function toLeg(item: Flight, number: string, date?: string): Promise<FlightLeg | null> {
  const callsign = clean(item?.callSign).replace(/\s/g, "").toUpperCase();
  const code = clean(item?.number).replace(/\s/g, "").toUpperCase();
  if (code !== number && callsign !== number) return null;
  const flightDate = normalizeFlightDate(clean(item.departure?.scheduledTime?.local).slice(0, 10));
  if (!flightDate || (date && flightDate !== date)) return null;
  const dep = movement(item.departure);
  const arr = movement(item.arrival);
  if (!dep || !arr || arr.scheduled <= dep.scheduled) return null;
  const [origin, destination] = await Promise.all([
    lookupAirportServer(dep.iata), lookupAirportServer(arr.iata),
  ]);
  const now = Date.now();
  const status = clean(item.status);
  return {
    id: `adb-${number}-${now}`, flightNumber: number, callsign: callsign || number,
    airline: clean(item.airline?.name) || "Commercial Airline",
    aircraft: clean(item.aircraft?.model) || "Commercial Aircraft",
    registration: clean(item.aircraft?.reg).toUpperCase() || "N/A",
    originIata: dep.iata, destinationIata: arr.iata, flightDate,
    originTimezone: origin?.timezone || dep.zone || undefined,
    destinationTimezone: destination?.timezone || arr.zone || undefined,
    originAirport: origin ?? undefined, destinationAirport: destination ?? undefined,
    scheduledDepartureUtc: dep.scheduled, scheduledArrivalUtc: arr.scheduled,
    estimatedDepartureUtc: dep.estimated, estimatedArrivalUtc: arr.estimated,
    departureTerminal: dep.terminal, arrivalTerminal: arr.terminal,
    departureGate: dep.gate, arrivalGate: arr.gate,
    arrivalBaggage: normalizeBaggageBelt(item.arrival?.baggageBelt),
    status: Object.hasOwn(statuses, status) ? statuses[status] : "scheduled",
    statusDetail: status === "GateClosed" ? "gate_closed"
      : status === "CanceledUncertain" ? "possible_cancellation" : undefined,
    delayMinutes: Math.max(dep.delay, arr.delay),
    departureDelayMinutes: dep.delay, arrivalDelayMinutes: arr.estimated ? arr.delay : dep.delay,
    cruiseAltitudeFt: 37000, cruiseSpeedKts: 480,
    dataSource: "aerodatabox", lastUpdatedUtc: new Date(now).toISOString(),
  };
}

export async function fetchFromAeroDataBox(number: string, key: string, date?: string) {
  const url = new URL("https://api.aerodatabox.com/flights/number/" + encodeURIComponent(number));
  if (date) {
    url.pathname += "/" + date;
    url.searchParams.set("dateLocalRole", "Departure");
  }
  try {
    const response = await fetchWithTimeout(url.href, {
      headers: { "X-Api-Key": key, Accept: "application/json" },
      cache: "no-store", redirect: "error",
    }, 8000);
    if (response.status === 429) {
      return { ok: false as const, status: 429, message: "AeroDataBox request limit reached." };
    }
    if (!response.ok && response.status !== 404) {
      return { ok: false as const, status: 502, message: `AeroDataBox unavailable (HTTP ${response.status}).` };
    }
    const rows = await safeReadJson<Flight[]>(response);
    if (response.status === 200 && !Array.isArray(rows)) {
      return { ok: false as const, status: 502, message: "Invalid AeroDataBox response." };
    }
    for (const row of Array.isArray(rows) ? rows : []) {
      const leg = await toLeg(row, number, date);
      if (leg) return { ok: true as const, leg, warnings: [] };
    }
    return { ok: false as const, status: 404, message: `No matching AeroDataBox flight for ${number}.` };
  } catch {
    return { ok: false as const, status: 502, message: "Could not retrieve AeroDataBox flight data." };
  }
}
