import { getAirport } from "./airports";
import { normalizeFlightIata, parseAviationStackTimeToUtc } from "./aviationStack";
import type { Airport, FlightLeg } from "./types";

export interface ManualLegDraft {
  id: string;
  originIata: string;
  destinationIata: string;
  flightNumber: string;
  departureDate: string; // YYYY-MM-DD in origin airport local time
  departureTime: string; // HH:mm in origin airport local time
  arrivalDate: string;   // YYYY-MM-DD in destination airport local time
  arrivalTime: string;   // HH:mm in destination airport local time
  departureTerminal?: string;
  departureGate?: string;
  arrivalTerminal?: string;
  arrivalGate?: string;
}

const IATA_PATTERN = /^[A-Z]{3}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^\d{2}:\d{2}$/;

export function airportDate(utc: string, timezone?: string): string | undefined {
  if (!timezone) return undefined;
  try {
    return new Intl.DateTimeFormat("sv-SE", { timeZone: timezone }).format(new Date(utc));
  } catch {
    return undefined;
  }
}

export function getLocalDateString(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function addDaysToIsoDate(isoDate: string, days: number): string {
  const match = isoDate.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return isoDate;
  const utc = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days)
  );
  const year = utc.getUTCFullYear();
  const month = String(utc.getUTCMonth() + 1).padStart(2, "0");
  const day = String(utc.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function getShortTzName(timeZone: string | undefined, dateIso?: string): string {
  const effectiveTz = timeZone || "UTC";
  try {
    const target = dateIso ? new Date(dateIso) : new Date();
    const safeDate = Number.isNaN(target.getTime()) ? new Date() : target;
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: effectiveTz,
      timeZoneName: "short",
    }).formatToParts(safeDate);
    return parts.find((p) => p.type === "timeZoneName")?.value ?? effectiveTz;
  } catch {
    return effectiveTz;
  }
}

export function createEmptyLegDraft(
  originIata: string,
  destinationIata: string,
  idSuffix: string,
  flightNumber = ""
): ManualLegDraft {
  return {
    id: `manual-${idSuffix}`,
    originIata,
    destinationIata,
    flightNumber,
    departureDate: "",
    departureTime: "",
    arrivalDate: "",
    arrivalTime: "",
    departureTerminal: "",
    departureGate: "",
    arrivalTerminal: "",
    arrivalGate: "",
  };
}

export function buildManualFlightLeg(
  draft: ManualLegDraft,
  label: string,
  airports: Record<string, Airport> = {}
): { leg?: FlightLeg; error?: string } {
  const originIata = draft.originIata.trim().toUpperCase();
  const destinationIata = draft.destinationIata.trim().toUpperCase();

  if (!IATA_PATTERN.test(originIata) || !IATA_PATTERN.test(destinationIata)) {
    return {
      error: `${label}: enter valid 3-letter airport codes (e.g. MAN, AMS, CPH, PLQ).`,
    };
  }
  if (originIata === destinationIata) {
    return {
      error: `${label}: departure and arrival airports must be different.`,
    };
  }

  const normalizedFlight = normalizeFlightIata(draft.flightNumber);
  if (!normalizedFlight) {
    return {
      error: `${label}: enter a valid flight number (e.g. KL1072, SK540, BT342).`,
    };
  }

  if (
    !DATE_PATTERN.test(draft.departureDate) ||
    !TIME_PATTERN.test(draft.departureTime)
  ) {
    return {
      error: `${label}: enter the departure date and local time.`,
    };
  }

  const effectiveArrDate = draft.arrivalDate || draft.departureDate;
  if (!DATE_PATTERN.test(effectiveArrDate) || !TIME_PATTERN.test(draft.arrivalTime)) {
    return {
      error: `${label}: enter the arrival date and local time.`,
    };
  }

  const originAirport = getAirport(originIata) ?? airports[originIata];
  const destinationAirport = getAirport(destinationIata) ?? airports[destinationIata];
  const originTimezone = originAirport?.timezone;
  const destinationTimezone = destinationAirport?.timezone;

  for (const airport of [originAirport, destinationAirport]) {
    if (!airportDate("2026-01-01", airport?.timezone)) {
      return { error: label + ": airport time zone unavailable. Check the codes and try again." };
    }
  }

  const scheduledDepartureUtc = parseAviationStackTimeToUtc(
    `${draft.departureDate}T${draft.departureTime}:00`,
    originTimezone
  );
  const scheduledArrivalUtc = parseAviationStackTimeToUtc(
    `${effectiveArrDate}T${draft.arrivalTime}:00`,
    destinationTimezone
  );

  if (!scheduledDepartureUtc || !scheduledArrivalUtc) {
    return {
      error: `${label}: departure or arrival date/time is invalid.`,
    };
  }

  if (new Date(scheduledArrivalUtc).getTime() <= new Date(scheduledDepartureUtc).getTime()) {
    return {
      error: `${label}: arrival time must be after departure time (check the date if arriving the next day).`,
    };
  }

  const depTerminal = draft.departureTerminal?.trim();
  const depGate = draft.departureGate?.trim().toUpperCase();
  const arrTerminal = draft.arrivalTerminal?.trim();
  const arrGate = draft.arrivalGate?.trim().toUpperCase();

  const leg: FlightLeg = {
    id: `${normalizedFlight}-${draft.departureDate}-${draft.id}`,
    flightNumber: normalizedFlight,
    callsign: normalizedFlight,
    airline: "Entered manually",
    aircraft: "Aircraft TBD",
    registration: "N/A",
    originIata,
    destinationIata,
    originTimezone,
    destinationTimezone,
    originAirport,
    destinationAirport,
    flightDate: draft.departureDate,
    scheduledDepartureUtc,
    scheduledArrivalUtc,
    departureTerminal: depTerminal || "Terminal TBD",
    departureGate: depGate || "TBD",
    arrivalTerminal: arrTerminal || "Terminal TBD",
    arrivalGate: arrGate || "TBD",
    status: "scheduled",
    delayMinutes: 0,
    cruiseAltitudeFt: 35000,
    cruiseSpeedKts: 440,
  };

  return { leg };
}
