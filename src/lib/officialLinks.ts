import { normalizeFlightIata } from "./aviationStack";
import type { FlightLeg } from "./types";

export interface OfficialCheckLink {
  id: string;
  label: string;
  url: string;
  kind: "airline" | "airport_dep" | "airport_arr" | "tracker";
  description: string;
}

interface AirportBoardEntry {
  departuresUrl: string;
  arrivalsUrl: string;
  shortName: string;
}

interface AirlineStatusEntry {
  label: string;
  url: string;
  buildFlightUrl?: (flightDigits: string) => string;
}

const AIRPORT_BOARDS: Record<string, AirportBoardEntry> = {
  MAN: {
    shortName: "MAN",
    departuresUrl: "https://www.manchesterairport.co.uk/departures/",
    arrivalsUrl: "https://www.manchesterairport.co.uk/arrivals/",
  },
  CPH: {
    shortName: "CPH",
    departuresUrl: "https://www.cph.dk/en/flight-information/departures",
    arrivalsUrl: "https://www.cph.dk/en/flight-information/arrivals",
  },
  AMS: {
    shortName: "AMS",
    departuresUrl: "https://www.schiphol.nl/en/departures/",
    arrivalsUrl: "https://www.schiphol.nl/en/arrivals/",
  },
  PLQ: {
    shortName: "PLQ",
    departuresUrl: "https://palanga-airport.lt/en/flights/flight-schedule/",
    arrivalsUrl: "https://palanga-airport.lt/en/flights/flight-schedule/",
  },
};

const SAS_ENTRY: AirlineStatusEntry = {
  label: "SAS status",
  url: "https://www.flysas.com/en/flight-status",
};
const KLM_ENTRY: AirlineStatusEntry = {
  label: "KLM status",
  url: "https://www.klm.com/flight-status",
};
const AIRBALTIC_ENTRY: AirlineStatusEntry = {
  label: "airBaltic status",
  url: "https://www.airbaltic.com/en/flight-status",
};
const NORWEGIAN_ENTRY: AirlineStatusEntry = {
  label: "Norwegian status",
  url: "https://www.norwegian.com/uk/flight-status/",
};
const RYANAIR_ENTRY: AirlineStatusEntry = {
  label: "Ryanair updates",
  url: "https://www.ryanair.com/gb/en/lp/travel-updates",
};
const EASYJET_ENTRY: AirlineStatusEntry = {
  label: "easyJet tracker",
  url: "https://www.easyjet.com/en/flight-tracker",
  buildFlightUrl: (digits) =>
    digits
      ? `https://www.easyjet.com/en/flight-tracker/${encodeURIComponent(digits)}`
      : "https://www.easyjet.com/en/flight-tracker",
};
const BA_ENTRY: AirlineStatusEntry = {
  label: "BA status",
  url: "https://www.britishairways.com/travel/flightstatus/public/en_gb",
};

const AIRLINE_STATUS_BY_PREFIX: Record<string, AirlineStatusEntry> = {
  SK: SAS_ENTRY,
  SAS: SAS_ENTRY,
  KL: KLM_ENTRY,
  KLM: KLM_ENTRY,
  BT: AIRBALTIC_ENTRY,
  BTI: AIRBALTIC_ENTRY,
  DY: NORWEGIAN_ENTRY,
  D8: NORWEGIAN_ENTRY,
  NOZ: NORWEGIAN_ENTRY,
  NSZ: NORWEGIAN_ENTRY,
  FR: RYANAIR_ENTRY,
  RK: RYANAIR_ENTRY,
  RYR: RYANAIR_ENTRY,
  U2: EASYJET_ENTRY,
  EC: EASYJET_ENTRY,
  DS: EASYJET_ENTRY,
  EZY: EASYJET_ENTRY,
  EJU: EASYJET_ENTRY,
  BA: BA_ENTRY,
  BAW: BA_ENTRY,
};

function parseAirlinePrefixAndDigits(raw?: string | null): {
  prefix: string;
  digits: string;
} | null {
  if (!raw) return null;
  const normalized = normalizeFlightIata(raw);
  if (!normalized) return null;
  const match = normalized.match(/^([A-Z0-9]{2,3}?)(\d{1,4})[A-Z]?$/);
  if (!match) return null;
  return { prefix: match[1], digits: match[2] };
}

function resolveAirlineLink(
  flightNumber: string,
  callsign?: string
): OfficialCheckLink | null {
  for (const candidate of [flightNumber, callsign]) {
    const parsed = parseAirlinePrefixAndDigits(candidate);
    if (!parsed) continue;
    const entry = AIRLINE_STATUS_BY_PREFIX[parsed.prefix];
    if (entry) {
      return {
        id: `airline-${parsed.prefix.toLowerCase()}`,
        label: entry.label,
        url: entry.buildFlightUrl ? entry.buildFlightUrl(parsed.digits) : entry.url,
        kind: "airline",
        description: `Check ${flightNumber} directly on the airline's official status page`,
      };
    }
  }
  return null;
}

/**
 * Build 1-tap official cross-check links for a flight leg:
 * - Official airline status page (when recognized)
 * - Official departure airport live board (MAN, CPH, AMS, PLQ)
 * - Official arrival airport live board (MAN, CPH, AMS, PLQ)
 * - Flightradar24 direct flight page (multi-day live & history cross-check)
 */
export function buildOfficialCheckLinks(
  leg: Pick<FlightLeg, "flightNumber" | "callsign" | "originIata" | "destinationIata">
): OfficialCheckLink[] {
  const links: OfficialCheckLink[] = [];

  const airlineLink = resolveAirlineLink(leg.flightNumber, leg.callsign);
  if (airlineLink) {
    links.push(airlineLink);
  }

  const originCode = leg.originIata.trim().toUpperCase();
  const destCode = leg.destinationIata.trim().toUpperCase();

  const originBoard = AIRPORT_BOARDS[originCode];
  if (originBoard) {
    links.push({
      id: `dep-${originCode.toLowerCase()}`,
      label: `${originBoard.shortName} departures`,
      url: originBoard.departuresUrl,
      kind: "airport_dep",
      description: `Official ${originBoard.shortName} live departures board`,
    });
  }

  const destBoard = AIRPORT_BOARDS[destCode];
  if (destBoard) {
    links.push({
      id: `arr-${destCode.toLowerCase()}`,
      label: `${destBoard.shortName} arrivals`,
      url: destBoard.arrivalsUrl,
      kind: "airport_arr",
      description: `Official ${destBoard.shortName} live arrivals board`,
    });
  }

  const normalizedFlight = normalizeFlightIata(leg.flightNumber);
  if (normalizedFlight) {
    links.push({
      id: `fr24-${normalizedFlight.toLowerCase()}`,
      label: "FR24",
      url: `https://www.flightradar24.com/data/flights/${encodeURIComponent(
        normalizedFlight.toLowerCase()
      )}`,
      kind: "tracker",
      description: `Check ${normalizedFlight} live status and recent history on Flightradar24`,
    });
  }

  return links;
}

/**
 * Detect suspicious date mismatches across connecting legs (e.g. an older saved
 * trip where one leg resolved to today and the other to a different day).
 */
export function detectJourneyDateWarning(
  legs: Pick<FlightLeg, "flightNumber" | "scheduledDepartureUtc" | "scheduledArrivalUtc" | "flightDate">[]
): string | null {
  if (legs.length < 2) return null;

  for (let i = 0; i < legs.length - 1; i++) {
    const first = legs[i];
    const second = legs[i + 1];
    const arrMs = new Date(first.scheduledArrivalUtc).getTime();
    const depMs = new Date(second.scheduledDepartureUtc).getTime();
    if (!Number.isFinite(arrMs) || !Number.isFinite(depMs)) continue;

    const gapHours = (depMs - arrMs) / (60 * 60 * 1000);
    if (gapHours < -2) {
      return `${second.flightNumber} departs before ${first.flightNumber} lands — check the travel dates on both flights.`;
    }
    if (gapHours > 24) {
      const firstDate = first.flightDate ?? first.scheduledDepartureUtc.slice(0, 10);
      const secondDate = second.flightDate ?? second.scheduledDepartureUtc.slice(0, 10);
      return `${first.flightNumber} (${firstDate}) and ${second.flightNumber} (${secondDate}) are over 24 hours apart — double-check the travel date.`;
    }
  }

  return null;
}
