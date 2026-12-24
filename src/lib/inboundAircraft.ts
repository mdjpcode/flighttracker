import { fetchAdsbLolByAircraft, type AdsbLolMatch } from "./adsbLol";
import { lookupAircraftEnrichment } from "./aircraftEnrichment";
import { lookupAirportServer } from "./airportLookup";
import { greatCircleDistanceNm } from "./flightMath";
import { fetchWithTimeout, safeReadJson } from "./http";
import type { Airport, InboundAircraftStatus } from "./types";

const NM_TO_MILES = 1.15078;
const AT_ORIGIN_RADIUS_MILES = 6;
const HEX_PATTERN = /^[0-9A-F]{6}$/;
const REG_PATTERN = /^[A-Z0-9-]{2,12}$/;

interface AirLabsLiveFlightItem {
  reg_number?: string | null;
  flight_iata?: string | null;
  flight_icao?: string | null;
  dep_iata?: string | null;
  arr_iata?: string | null;
  lat?: number | null;
  lng?: number | null;
  status?: string | null;
  alt?: number | null;
  speed?: number | null;
}

interface AirLabsFlightsResponse {
  response?: AirLabsLiveFlightItem[];
}

export function classifyInboundPosition(params: {
  origin: Airport;
  registration?: string;
  scheduledCallsign?: string;
  match: AdsbLolMatch;
  routeOriginIata?: string;
  routeDestIata?: string;
  nowMs?: number;
}): InboundAircraftStatus {
  const {
    origin,
    registration,
    scheduledCallsign,
    match,
    routeOriginIata,
    routeDestIata,
    nowMs = Date.now(),
  } = params;

  const reg = match.registration ?? registration;
  const distMiles = Math.round(
    greatCircleDistanceNm(
      match.livePosition.lat,
      match.livePosition.lon,
      origin.lat,
      origin.lon
    ) * NM_TO_MILES
  );
  const onGround =
    match.onGround ??
    (match.livePosition.altitudeFt <= 0 && match.livePosition.groundSpeedKts < 45);
  const currentCallsign = match.callsign?.trim().toUpperCase() || undefined;
  const previousRoute =
    routeOriginIata && routeDestIata ? `${routeOriginIata} → ${routeDestIata}` : undefined;
  const checkedAtUtc = new Date(nowMs).toISOString();
  const planeLabel = reg && reg !== "N/A" ? reg : "Assigned aircraft";

  if (onGround && distMiles <= AT_ORIGIN_RADIUS_MILES) {
    return {
      state: "at_origin",
      headline: `Plane is at ${origin.iata}`,
      detail: `${planeLabel} is on the ground at ${origin.city} (${origin.iata}).`,
      registration: reg,
      currentCallsign,
      previousRoute,
      distanceMiles: distMiles,
      onGround: true,
      source: "adsb.lol",
      checkedAtUtc,
    };
  }

  const headingToOrigin =
    Boolean(routeDestIata && routeDestIata === origin.iata) ||
    Boolean(
      currentCallsign &&
        scheduledCallsign &&
        currentCallsign === scheduledCallsign
    );

  if (!onGround && (headingToOrigin || distMiles <= 450)) {
    const flightText = currentCallsign
      ? `${currentCallsign}${previousRoute ? ` (${previousRoute})` : ""}`
      : planeLabel;
    return {
      state: headingToOrigin ? "approaching" : "elsewhere",
      headline: headingToOrigin
        ? `Inbound plane airborne · ${distMiles} mi away`
        : `Plane airborne elsewhere · ${distMiles} mi away`,
      detail: headingToOrigin
        ? `${flightText} is in the air heading towards ${origin.iata}.`
        : `${flightText} is currently airborne ${distMiles} mi from ${origin.iata} — not confirmed on the way yet.`,
      registration: reg,
      currentCallsign,
      previousRoute,
      distanceMiles: distMiles,
      onGround: false,
      source: "adsb.lol",
      checkedAtUtc,
    };
  }

  const locationNote = onGround
    ? `${planeLabel} is on the ground ${distMiles} mi from ${origin.iata}`
    : `${planeLabel} is airborne ${distMiles} mi from ${origin.iata}`;

  return {
    state: "elsewhere",
    headline: `Plane not at ${origin.iata} yet`,
    detail: `${locationNote}${previousRoute ? ` (${previousRoute})` : ""}. Watch for knock-on departure delay.`,
    registration: reg,
    currentCallsign,
    previousRoute,
    distanceMiles: distMiles,
    onGround,
    source: "adsb.lol",
    checkedAtUtc,
  };
}

async function lookupAirLabsByRegistration(
  reg: string,
  origin: Airport,
  nowMs: number
): Promise<InboundAircraftStatus | null> {
  const apiKey = process.env.AIRLABS_API_KEY?.trim();
  if (!apiKey) return null;

  try {
    const url = `https://airlabs.co/api/v9/flights?reg_number=${encodeURIComponent(reg)}&api_key=${encodeURIComponent(apiKey)}`;
    const res = await fetchWithTimeout(url, { cache: "no-store" }, 5000);
    if (!res.ok) return null;

    const payload = await safeReadJson<AirLabsFlightsResponse>(res);
    const items = Array.isArray(payload?.response) ? payload.response : [];
    const active = items[0];
    if (!active) return null;

    const dep = active.dep_iata?.trim().toUpperCase() || undefined;
    const arr = active.arr_iata?.trim().toUpperCase() || undefined;
    const previousRoute = dep && arr ? `${dep} → ${arr}` : undefined;
    const currentCallsign =
      active.flight_iata?.trim().toUpperCase() ||
      active.flight_icao?.trim().toUpperCase() ||
      undefined;
    const checkedAtUtc = new Date(nowMs).toISOString();
    const hasCoords =
      typeof active.lat === "number" &&
      Number.isFinite(active.lat) &&
      typeof active.lng === "number" &&
      Number.isFinite(active.lng);
    const distMiles = hasCoords
      ? Math.round(
          greatCircleDistanceNm(active.lat!, active.lng!, origin.lat, origin.lon) *
            NM_TO_MILES
        )
      : undefined;
    const status = (active.status ?? "").toLowerCase();

    if (arr === origin.iata && status === "landed") {
      return {
        state: "at_origin",
        headline: `Plane is at ${origin.iata}`,
        detail: `${reg} has landed at ${origin.iata}${previousRoute ? ` from ${dep}` : ""}.`,
        registration: reg,
        currentCallsign,
        previousRoute,
        distanceMiles: distMiles,
        onGround: true,
        source: "airlabs",
        checkedAtUtc,
      };
    }

    if (arr === origin.iata && status === "en-route") {
      return {
        state: "approaching",
        headline:
          distMiles !== undefined
            ? `Inbound plane airborne · ${distMiles} mi away`
            : `Inbound plane airborne`,
        detail: `${currentCallsign ?? reg}${previousRoute ? ` (${previousRoute})` : ""} is on its way to ${origin.iata}.`,
        registration: reg,
        currentCallsign,
        previousRoute,
        distanceMiles: distMiles,
        onGround: false,
        source: "airlabs",
        checkedAtUtc,
      };
    }

    return {
      state: "elsewhere",
      headline: `Plane not at ${origin.iata} yet`,
      detail: `${reg} is assigned to ${currentCallsign ?? "another flight"}${previousRoute ? ` (${previousRoute})` : ""}${distMiles !== undefined ? `, ${distMiles} mi away` : ""}.`,
      registration: reg,
      currentCallsign,
      previousRoute,
      distanceMiles: distMiles,
      onGround: status === "landed" || status === "scheduled",
      source: "airlabs",
      checkedAtUtc,
    };
  } catch {
    return null;
  }
}

/**
 * Determine whether the physical aircraft assigned to a flight has arrived at
 * its departure airport using live ADSB.lol tail/hex position (and optional AirLabs).
 */
export async function checkInboundAircraft(params: {
  originIata: string;
  registration?: string | null;
  hex?: string | null;
  scheduledCallsign?: string | null;
}): Promise<InboundAircraftStatus> {
  const nowMs = Date.now();
  const checkedAtUtc = new Date(nowMs).toISOString();
  const originIata = params.originIata.trim().toUpperCase();
  const rawReg = params.registration?.trim().toUpperCase() ?? "";
  const rawHex = params.hex?.trim().toUpperCase() ?? "";
  const reg = rawReg !== "N/A" && REG_PATTERN.test(rawReg) ? rawReg : undefined;
  const hex = HEX_PATTERN.test(rawHex) ? rawHex : undefined;

  if (!reg && !hex) {
    return {
      state: "unavailable",
      headline: "Aircraft not assigned yet",
      detail:
        "Airlines typically assign the tail number 2–12 hours before takeoff. Refresh closer to departure to check if the plane has arrived.",
      checkedAtUtc,
    };
  }

  const origin = await lookupAirportServer(originIata);
  if (!origin) {
    return {
      state: "unavailable",
      headline: "Unable to check aircraft location",
      detail: `Coordinates unavailable for ${originIata}.`,
      registration: reg,
      checkedAtUtc,
    };
  }

  const adsbMatch = await fetchAdsbLolByAircraft({ reg, hex });
  if (adsbMatch) {
    let routeOriginIata: string | undefined;
    let routeDestIata: string | undefined;
    if (adsbMatch.callsign) {
      const enrich = await lookupAircraftEnrichment({
        callsign: adsbMatch.callsign,
        reg: adsbMatch.registration ?? reg,
        hex: adsbMatch.icao24 ?? hex,
      });
      routeOriginIata = enrich?.route?.originIata;
      routeDestIata = enrich?.route?.destIata;
    }

    return classifyInboundPosition({
      origin,
      registration: reg,
      scheduledCallsign: params.scheduledCallsign?.trim().toUpperCase(),
      match: adsbMatch,
      routeOriginIata,
      routeDestIata,
      nowMs,
    });
  }

  if (reg) {
    const airLabsStatus = await lookupAirLabsByRegistration(reg, origin, nowMs);
    if (airLabsStatus) return airLabsStatus;
  }

  return {
    state: "unavailable",
    headline: "Plane position not live yet",
    detail: `${reg ?? hex} isn't transmitting live right now — it may be parked with power off at the gate or between sectors.`,
    registration: reg,
    checkedAtUtc,
  };
}
