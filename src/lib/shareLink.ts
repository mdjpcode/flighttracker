import { airportDate } from "./journeySetup";
import { getAirport } from "./airports";
import { normalizeFlightDate, normalizeFlightIata } from "./aviationStack";
import { isValidIsoTimestamp } from "./storage";
import type { FlightLeg, Journey } from "./types";

export type ParsedShareLink =
  | {
      kind: "lookup";
      flights: string[];
      /** Optional shared travel date (YYYY-MM-DD) when encoded in the link. */
      date?: string;
      /** Optional per-flight dates aligned with `flights` when legs span different days. */
      flightDates?: Array<string | undefined>;
    }
  | {
      kind: "manual";
      journey: Journey;
    };

type CompactLegTuple = [
  flightNumber: string,
  originIata: string,
  destinationIata: string,
  scheduledDepartureUtc: string,
  scheduledArrivalUtc: string,
  departureTerminal?: string,
  departureGate?: string,
  arrivalTerminal?: string,
  arrivalGate?: string,
  flightDate?: string,
];

interface CompactManualPayload {
  l: CompactLegTuple[];
}

const IATA_PATTERN = /^[A-Z]{3}$/;

function toBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(encoded: string): string | null {
  try {
    const padded =
      encoded.replace(/-/g, "+").replace(/_/g, "/") +
      "=".repeat((4 - (encoded.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

/**
 * Build a shareable query string for a journey.
 * Live-looked-up trips use clean human-readable `?f1=KL1072&f2=BT342&date=2026-12-26` links.
 * Manually entered trips encode a compact validated `?trip=...` payload so sharing
 * works even without a live API key or for future dates.
 */
export function buildShareQuery(journey: Journey): string {
  const params = new URLSearchParams();
  const isManualOnly = journey.legs.some((leg) => !leg.dataSource);

  if (!isManualOnly) {
    const legs = journey.legs.slice(0, 4);
    legs.forEach((leg, idx) => {
      const code = normalizeFlightIata(leg.flightNumber);
      if (code) params.set(`f${idx + 1}`, code);
    });

    const legDates = legs.map((leg) => normalizeFlightDate(leg.flightDate) ?? undefined);
    const primaryDate =
      normalizeFlightDate(journey.travelDate) ??
      legDates.find((d): d is string => Boolean(d));

    if (primaryDate) {
      params.set("date", primaryDate);
      legDates.forEach((d, idx) => {
        if (d && d !== primaryDate) {
          params.set(`d${idx + 1}`, d);
        }
      });
    }

    return `?${params.toString()}`;
  }

  const payload: CompactManualPayload = {
    l: journey.legs.slice(0, 4).map((leg) => [
      leg.flightNumber,
      leg.originIata,
      leg.destinationIata,
      leg.scheduledDepartureUtc,
      leg.scheduledArrivalUtc,
      leg.departureTerminal !== "Terminal TBD" ? leg.departureTerminal : undefined,
      leg.departureGate !== "TBD" ? leg.departureGate : undefined,
      leg.arrivalTerminal !== "Terminal TBD" ? leg.arrivalTerminal : undefined,
      leg.arrivalGate !== "TBD" ? leg.arrivalGate : undefined,
      leg.flightDate ?? airportDate(leg.scheduledDepartureUtc, leg.originTimezone),
    ]),
  };

  params.set("trip", toBase64Url(JSON.stringify(payload)));
  return `?${params.toString()}`;
}

export function mergeSharedJourney(saved: Journey[], incoming: Journey): Journey[] {
  const sameTrip = (trip: Journey) => trip.legs.length === incoming.legs.length &&
    trip.legs.every((leg, index) => {
      const other = incoming.legs[index];
      return leg.flightNumber === other.flightNumber && leg.originIata === other.originIata &&
        leg.destinationIata === other.destinationIata &&
        Date.parse(leg.scheduledDepartureUtc) === Date.parse(other.scheduledDepartureUtc);
    });
  const existing = saved.find(sameTrip);
  if (!existing) return [incoming, ...saved];
  const selected = incoming.legs.every(l => l.dataSource)
    ? { ...existing, legs: incoming.legs.map((leg, i) => ({
        ...leg, id: existing.legs[i].id, manualRegistration: existing.legs[i].manualRegistration,
      })) }
    : existing;
  return [selected, ...saved.filter(j => j !== existing)];
}

export function parseShareParams(searchParams: URLSearchParams): ParsedShareLink | null {
  const tripParam = searchParams.get("trip");
  if (tripParam && tripParam.length <= 2000) {
    const decoded = fromBase64Url(tripParam);
    if (!decoded) return null;
    try {
      const parsed = JSON.parse(decoded) as CompactManualPayload;
      if (!parsed || !Array.isArray(parsed.l) || parsed.l.length === 0) return null;

      const legs: FlightLeg[] = [];
      for (let i = 0; i < Math.min(4, parsed.l.length); i++) {
        const tuple = parsed.l[i];
        if (!Array.isArray(tuple) || tuple.length < 5) continue;
        const [rawFlight, rawOrigin, rawDest, rawDep, rawArr, depTerm, depGate, arrTerm, arrGate] =
          tuple;
        const flightNumber =
          typeof rawFlight === "string" ? normalizeFlightIata(rawFlight) : null;
        const originIata =
          typeof rawOrigin === "string" ? rawOrigin.trim().toUpperCase() : "";
        const destinationIata =
          typeof rawDest === "string" ? rawDest.trim().toUpperCase() : "";
        if (
          !flightNumber ||
          !IATA_PATTERN.test(originIata) ||
          !IATA_PATTERN.test(destinationIata) ||
          !isValidIsoTimestamp(rawDep) ||
          !isValidIsoTimestamp(rawArr)
        ) {
          continue;
        }
        const originAirport = getAirport(originIata);
        const destinationAirport = getAirport(destinationIata);

        legs.push({
          id: `shared-${flightNumber}-${i}`,
          flightNumber,
          callsign: flightNumber,
          airline: "Shared flight",
          aircraft: "Aircraft TBD",
          registration: "N/A",
          originIata,
          destinationIata,
          originTimezone: originAirport?.timezone,
          destinationTimezone: destinationAirport?.timezone,
          originAirport,
          destinationAirport,
          flightDate: normalizeFlightDate(tuple[9]) ?? airportDate(rawDep, originAirport?.timezone),
          scheduledDepartureUtc: new Date(rawDep).toISOString(),
          scheduledArrivalUtc: new Date(rawArr).toISOString(),
          departureTerminal:
            typeof depTerm === "string" && depTerm.trim() ? depTerm.trim() : "Terminal TBD",
          departureGate:
            typeof depGate === "string" && depGate.trim() ? depGate.trim().toUpperCase() : "TBD",
          arrivalTerminal:
            typeof arrTerm === "string" && arrTerm.trim() ? arrTerm.trim() : "Terminal TBD",
          arrivalGate:
            typeof arrGate === "string" && arrGate.trim() ? arrGate.trim().toUpperCase() : "TBD",
          status: "scheduled",
          delayMinutes: 0,
          cruiseAltitudeFt: 35000,
          cruiseSpeedKts: 440,
        });
      }

      if (legs.length === 0) return null;
      const routeCodes = [legs[0].originIata, ...legs.map((l) => l.destinationIata)];
      return {
        kind: "manual",
        journey: {
          id: `shared-${Date.now()}`,
          travelerName: routeCodes.join(" → "),
          title: routeCodes.join(" → "),
          subtitle: legs.map((l) => l.flightNumber).join(" · "),
          travelDate: legs[0].flightDate,
          legs,
        },
      };
    } catch {
      return null;
    }
  }

  const sharedDate = normalizeFlightDate(searchParams.get("date")) ?? undefined;
  const flights: string[] = [];
  const perLegDates: Array<string | undefined> = [];

  for (let i = 1; i <= 4; i++) {
    const raw = searchParams.get(`f${i}`);
    if (!raw) continue;
    const normalized = normalizeFlightIata(raw);
    if (normalized) {
      flights.push(normalized);
      const legDate = normalizeFlightDate(searchParams.get(`d${i}`)) ?? sharedDate;
      perLegDates.push(legDate);
    }
  }
  if (flights.length === 0) {
    const listParam = searchParams.get("flights");
    if (listParam) {
      for (const part of listParam.split(",").slice(0, 4)) {
        const normalized = normalizeFlightIata(part);
        if (normalized) {
          flights.push(normalized);
          perLegDates.push(sharedDate);
        }
      }
    }
  }

  if (flights.length === 0) return null;

  const hasPerLegVariation = perLegDates.some((d) => d !== sharedDate);

  return {
    kind: "lookup",
    flights,
    ...(sharedDate ? { date: sharedDate } : {}),
    ...(hasPerLegVariation ? { flightDates: perLegDates } : {}),
  };
}

interface ClipboardTarget {
  clipboard?: {
    writeText?: (text: string) => Promise<void>;
  };
  document?: Pick<Document, "body" | "createElement" | "execCommand">;
}

/**
 * Copy a share URL to the clipboard without invoking the native share sheet.
 * Falls back to a hidden textarea + execCommand when the Clipboard API is unavailable or blocked.
 */
export async function copyShareLink(
  url: string,
  target?: ClipboardTarget
): Promise<boolean> {
  if (!url.trim()) return false;

  const clipboard =
    target !== undefined
      ? target.clipboard
      : typeof navigator !== "undefined"
        ? navigator.clipboard
        : undefined;

  if (clipboard && typeof clipboard.writeText === "function") {
    try {
      await clipboard.writeText(url);
      return true;
    } catch {
      // Fall through to legacy textarea copy fallback.
    }
  }

  const doc =
    target !== undefined
      ? target.document
      : typeof document !== "undefined"
        ? document
        : undefined;

  if (
    !doc ||
    !doc.body ||
    typeof doc.createElement !== "function" ||
    typeof doc.execCommand !== "function"
  ) {
    return false;
  }

  const textarea = doc.createElement("textarea");
  textarea.value = url;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "0";
  textarea.style.left = "0";
  textarea.style.opacity = "0";
  textarea.style.pointerEvents = "none";
  doc.body.appendChild(textarea);

  try {
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange?.(0, url.length);
    return doc.execCommand("copy");
  } catch {
    return false;
  } finally {
    textarea.remove();
  }
}
