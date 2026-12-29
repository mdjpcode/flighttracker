import {
  fetchAdsbLolByAircraft,
  fetchAdsbLolPosition,
  type AdsbLolMatch,
} from "./adsbLol";
import { lookupAircraftRoute } from "./aircraftEnrichment";
import { lookupAirportServer } from "./airportLookup";
import { findNearestAirport } from "./airports";
import { greatCircleDistanceNm } from "./flightMath";
import { fetchWithTimeout, safeReadJson } from "./http";
import { normalizeRegistration } from "./inboundHelpers";
import type { Airport, InboundAircraftStatus, InboundAirportRef } from "./types";

const NM_TO_MILES = 1.15078;
const AT_ORIGIN_RADIUS_MILES = 6;
const NEAR_AIRPORT_RADIUS_MILES = 12;
const HEX_PATTERN = /^[0-9A-F]{6}$/;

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
  dir?: number | null;
  updated?: number | null;
}

interface AirLabsFlightsResponse {
  response?: AirLabsLiveFlightItem[];
}

function toAirportRef(airport: Airport): InboundAirportRef {
  return {
    iata: airport.iata,
    city: airport.city,
    name: airport.name,
  };
}

function estimateMinutesRemaining(distNm: number, groundSpeedKts: number): number | undefined {
  if (!Number.isFinite(distNm) || !Number.isFinite(groundSpeedKts)) return undefined;
  if (distNm <= 0 || groundSpeedKts < 80) return undefined;
  return Math.max(1, Math.round((distNm / groundSpeedKts) * 60));
}

function computeRouteProgressPct(
  lat: number,
  lon: number,
  routeOrigin?: Airport | null,
  routeDest?: Airport | null
): number | undefined {
  if (!routeOrigin || !routeDest) return undefined;
  const totalNm = greatCircleDistanceNm(
    routeOrigin.lat,
    routeOrigin.lon,
    routeDest.lat,
    routeDest.lon
  );
  if (!Number.isFinite(totalNm) || totalNm < 10) return undefined;
  const remainingNm = greatCircleDistanceNm(lat, lon, routeDest.lat, routeDest.lon);
  const rawPct = Math.round(((totalNm - remainingNm) / totalNm) * 100);
  return Math.min(98, Math.max(2, rawPct));
}

export function classifyInboundPosition(params: {
  origin: Airport;
  registration?: string;
  scheduledCallsign?: string;
  match: AdsbLolMatch;
  routeOriginIata?: string;
  routeDestIata?: string;
  routeOriginAirport?: Airport | null;
  routeDestAirport?: Airport | null;
  currentAirport?: Airport | null;
  nowMs?: number;
}): InboundAircraftStatus {
  const {
    origin,
    registration,
    scheduledCallsign,
    match,
    routeOriginIata,
    routeDestIata,
    routeOriginAirport,
    routeDestAirport,
    currentAirport,
    nowMs = Date.now(),
  } = params;

  const reg = match.registration ?? registration;
  const distNm = greatCircleDistanceNm(
    match.livePosition.lat,
    match.livePosition.lon,
    origin.lat,
    origin.lon
  );
  const distMiles = Math.round(distNm * NM_TO_MILES);
  const onGround =
    match.onGround ??
    (match.livePosition.altitudeFt <= 0 && match.livePosition.groundSpeedKts < 45);
  const currentCallsign = match.callsign?.trim().toUpperCase() || undefined;
  const previousRoute =
    routeOriginIata && routeDestIata ? `${routeOriginIata} → ${routeDestIata}` : undefined;
  const checkedAtUtc = new Date(nowMs).toISOString();
  const planeLabel = reg && reg !== "N/A" ? reg : "Assigned aircraft";
  const altitudeFt = onGround ? 0 : Math.max(0, Math.round(match.livePosition.altitudeFt));
  const groundSpeedKts = Math.max(0, Math.round(match.livePosition.groundSpeedKts));
  const headingDeg = Math.round(((match.livePosition.headingDeg % 360) + 360) % 360);
  const positionUpdatedAtUtc = match.livePosition.updatedAtUtc;

  const common = {
    originIata: origin.iata,
    registration: reg,
    currentCallsign,
    previousRoute,
    routeOriginIata,
    routeDestIata,
    distanceMiles: distMiles,
    altitudeFt,
    groundSpeedKts,
    headingDeg,
    onGround,
    positionUpdatedAtUtc,
    source: "adsb.lol" as const,
    checkedAtUtc,
  };

  if (onGround && distMiles <= AT_ORIGIN_RADIUS_MILES) {
    return {
      ...common,
      state: "at_origin",
      currentAirport: toAirportRef(origin),
      routeProgressPct: 100,
      headline: `Plane is at ${origin.city} (${origin.iata})`,
      detail: `${planeLabel} is on the ground at ${origin.city} (${origin.iata})${previousRoute ? ` after ${previousRoute}` : ""}.`,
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
    const estimatedMinutesOut = headingToOrigin
      ? estimateMinutesRemaining(distNm, groundSpeedKts)
      : undefined;
    const routeProgressPct = computeRouteProgressPct(
      match.livePosition.lat,
      match.livePosition.lon,
      routeOriginAirport,
      headingToOrigin ? origin : routeDestAirport
    );

    if (headingToOrigin) {
      return {
        ...common,
        state: "approaching",
        estimatedMinutesOut,
        routeProgressPct,
        headline: "Inbound plane is on its way",
        detail: `${flightText} is airborne ${distMiles} mi from ${origin.iata}${estimatedMinutesOut ? ` (~${estimatedMinutesOut} min est.)` : ""}.`,
      };
    }

    return {
      ...common,
      state: "elsewhere",
      routeProgressPct,
      headline: previousRoute
        ? `Plane is flying ${previousRoute}`
        : `Plane airborne elsewhere · ${distMiles} mi away`,
      detail: `${flightText} is airborne ${distMiles} mi from ${origin.iata} — not confirmed on the way yet.`,
    };
  }

  if (onGround) {
    const detectedAirport =
      currentAirport ??
      findNearestAirport(
        match.livePosition.lat,
        match.livePosition.lon,
        NEAR_AIRPORT_RADIUS_MILES
      )?.airport ??
      null;

    if (detectedAirport && detectedAirport.iata !== origin.iata) {
      return {
        ...common,
        state: "elsewhere",
        currentAirport: toAirportRef(detectedAirport),
        headline: `Plane is parked at ${detectedAirport.city} (${detectedAirport.iata})`,
        detail: `${planeLabel} is on the ground ${distMiles} mi from ${origin.iata}${previousRoute ? ` (${previousRoute})` : ""}. Watch for knock-on departure delay.`,
      };
    }

    return {
      ...common,
      state: "elsewhere",
      headline: `Plane not at ${origin.iata} yet`,
      detail: `${planeLabel} is on the ground ${distMiles} mi from ${origin.iata}${previousRoute ? ` (${previousRoute})` : ""}. Watch for knock-on departure delay.`,
    };
  }

  const routeProgressPct = computeRouteProgressPct(
    match.livePosition.lat,
    match.livePosition.lon,
    routeOriginAirport,
    routeDestAirport
  );

  return {
    ...common,
    state: "elsewhere",
    routeProgressPct,
    headline: previousRoute
      ? `Plane is flying ${previousRoute}`
      : `Plane not at ${origin.iata} yet`,
    detail: `${planeLabel} is airborne ${distMiles} mi from ${origin.iata}${previousRoute ? ` (${previousRoute})` : ""}. Watch for knock-on departure delay.`,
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
    const distNm = hasCoords
      ? greatCircleDistanceNm(active.lat!, active.lng!, origin.lat, origin.lon)
      : undefined;
    const distMiles = distNm !== undefined ? Math.round(distNm * NM_TO_MILES) : undefined;
    const altitudeFt =
      typeof active.alt === "number" && Number.isFinite(active.alt) && active.alt > 0
        ? Math.round(active.alt * 3.28084)
        : undefined;
    const groundSpeedKts =
      typeof active.speed === "number" && Number.isFinite(active.speed) && active.speed > 0
        ? Math.round(active.speed * 0.539957)
        : undefined;
    const headingDeg =
      typeof active.dir === "number" && Number.isFinite(active.dir)
        ? Math.round(((active.dir % 360) + 360) % 360)
        : undefined;
    const positionUpdatedAtUtc =
      typeof active.updated === "number" && Number.isFinite(active.updated) && active.updated > 0
        ? new Date(active.updated * 1000).toISOString()
        : undefined;
    const status = (active.status ?? "").toLowerCase();

    const common = {
      originIata: origin.iata,
      registration: reg,
      currentCallsign,
      previousRoute,
      routeOriginIata: dep,
      routeDestIata: arr,
      distanceMiles: distMiles,
      altitudeFt: status === "landed" || status === "scheduled" ? 0 : altitudeFt,
      groundSpeedKts: status === "landed" || status === "scheduled" ? 0 : groundSpeedKts,
      headingDeg,
      positionUpdatedAtUtc,
      source: "airlabs" as const,
      checkedAtUtc,
    };

    const onGround = status === "landed" || status === "scheduled";
    if (onGround && (distNm !== undefined
      ? distNm * NM_TO_MILES <= NEAR_AIRPORT_RADIUS_MILES
      : arr === origin.iata && status === "landed")) {
      return {
        ...common,
        state: "at_origin",
        currentAirport: toAirportRef(origin),
        routeProgressPct: 100,
        headline: `Plane is at ${origin.city} (${origin.iata})`,
        detail: `${reg} is at ${origin.city} (${origin.iata}).`,
        onGround: true,
      };
    }

    if (arr === origin.iata && status === "en-route") {
      const estimatedMinutesOut =
        distNm !== undefined && groundSpeedKts !== undefined
          ? estimateMinutesRemaining(distNm, groundSpeedKts)
          : undefined;
      return {
        ...common,
        state: "approaching",
        estimatedMinutesOut,
        headline: "Inbound plane is on its way",
        detail: `${currentCallsign ?? reg}${previousRoute ? ` (${previousRoute})` : ""} is on its way to ${origin.iata}${distMiles !== undefined ? ` (${distMiles} mi away)` : ""}.`,
        onGround: false,
      };
    }

    let currentAirport: InboundAirportRef | undefined;
    if (onGround && hasCoords) {
      const nearest = findNearestAirport(
        active.lat!,
        active.lng!,
        NEAR_AIRPORT_RADIUS_MILES
      );
      if (nearest && nearest.airport.iata !== origin.iata) {
        currentAirport = toAirportRef(nearest.airport);
      }
    }

    return {
      ...common,
      state: "elsewhere",
      currentAirport,
      headline: currentAirport
        ? `Plane is parked at ${currentAirport.city} (${currentAirport.iata})`
        : previousRoute && !onGround
          ? `Plane is flying ${previousRoute}`
          : `Plane not at ${origin.iata} yet`,
      detail: `${reg} is assigned to ${currentCallsign ?? "another flight"}${previousRoute ? ` (${previousRoute})` : ""}${distMiles !== undefined ? `, ${distMiles} mi away` : ""}.`,
      onGround,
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
  allowAirLabs?: boolean;
  originIata: string;
  registration?: string | null;
  hex?: string | null;
  scheduledCallsign?: string | null;
}): Promise<InboundAircraftStatus> {
  const nowMs = Date.now();
  const checkedAtUtc = new Date(nowMs).toISOString();
  const originIata = params.originIata.trim().toUpperCase();
  const reg = normalizeRegistration(params.registration);
  const rawHex = params.hex?.trim().toUpperCase() ?? "";
  const hex = HEX_PATTERN.test(rawHex) ? rawHex : undefined;
  const scheduledCallsign =
    params.scheduledCallsign?.trim().toUpperCase().replace(/[^A-Z0-9]/g, "") || undefined;

  const missingTailResult: InboundAircraftStatus = {
    state: "unavailable",
    reason: "unassigned",
    originIata,
    headline: "Tail number not in free feed",
    detail:
      "Free flight feeds often omit tail numbers before takeoff. Grab it from Flightradar24 and paste it below to track live.",
    checkedAtUtc,
  };

  if (!reg && !hex && !scheduledCallsign) {
    return missingTailResult;
  }

  const origin = await lookupAirportServer(originIata);
  if (!origin) {
    return {
      state: "unavailable",
      reason: "unknown_origin",
      originIata,
      headline: "Unable to check aircraft location",
      detail: `Coordinates unavailable for ${originIata}.`,
      registration: reg,
      checkedAtUtc,
    };
  }

  let adsbMatch =
    reg || hex ? await fetchAdsbLolByAircraft({ reg, hex }) : null;
  if (!adsbMatch && !reg && !hex && scheduledCallsign) {
    adsbMatch = await fetchAdsbLolPosition({ callsign: scheduledCallsign });
  }

  if (adsbMatch) {
    let routeOriginIata: string | undefined;
    let routeDestIata: string | undefined;
    if (adsbMatch.callsign) {
      const route = await lookupAircraftRoute(adsbMatch.callsign, adsbMatch.registration ?? reg, adsbMatch.icao24 ?? hex);
      routeOriginIata = route?.originIata;
      routeDestIata = route?.destIata;
    }

    const [routeOriginAirport, routeDestAirport] = await Promise.all([
      routeOriginIata ? lookupAirportServer(routeOriginIata) : Promise.resolve(null),
      routeDestIata
        ? routeDestIata === origin.iata
          ? Promise.resolve(origin)
          : lookupAirportServer(routeDestIata)
        : Promise.resolve(null),
    ]);

    const onGround =
      adsbMatch.onGround ??
      (adsbMatch.livePosition.altitudeFt <= 0 &&
        adsbMatch.livePosition.groundSpeedKts < 45);

    let currentAirport: Airport | null = null;
    if (onGround) {
      currentAirport =
        findNearestAirport(
          adsbMatch.livePosition.lat,
          adsbMatch.livePosition.lon,
          NEAR_AIRPORT_RADIUS_MILES
        )?.airport ?? null;

      // Fall back to route airports in case aircraft is parked outside the curated hub list
      if (!currentAirport) {
        const candidates = [routeDestAirport, routeOriginAirport].filter(
          (a): a is Airport => Boolean(a)
        );
        for (const candidate of candidates) {
          const miles =
            greatCircleDistanceNm(
              adsbMatch.livePosition.lat,
              adsbMatch.livePosition.lon,
              candidate.lat,
              candidate.lon
            ) * NM_TO_MILES;
          if (miles <= NEAR_AIRPORT_RADIUS_MILES) {
            currentAirport = candidate;
            break;
          }
        }
      }
    }

    return classifyInboundPosition({
      origin,
      registration: reg,
      scheduledCallsign: params.scheduledCallsign?.trim().toUpperCase(),
      match: adsbMatch,
      routeOriginIata,
      routeDestIata,
      routeOriginAirport,
      routeDestAirport,
      currentAirport,
      nowMs,
    });
  }

  if (reg && params.allowAirLabs !== false) {
    const airLabsStatus = await lookupAirLabsByRegistration(reg, origin, nowMs);
    if (airLabsStatus) return airLabsStatus;
  }

  if (!reg && !hex) {
    return missingTailResult;
  }

  return {
    state: "unavailable",
    reason: "no_signal",
    originIata: origin.iata,
    headline: `No live signal for ${reg ?? hex}`,
    detail:
      "It may be parked powered off between flights. Check Flightradar24 for recent history, or re-check shortly.",
    registration: reg,
    checkedAtUtc,
  };
}
