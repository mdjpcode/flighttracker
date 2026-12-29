import { getSchengenCrossing, isSameCountry, resolveAirport } from "./airports";
import type {
  ComputedLeg,
  ConnectionAssessment,
  ConnectionRiskLevel,
  FlightLeg,
  SchengenCrossing,
} from "./types";

const MS_PER_MINUTE = 60_000;

export const BUFFER_RED_MAX_EXCLUSIVE = 45;   // < 45 min => Red
export const BUFFER_AMBER_MAX_EXCLUSIVE = 71; // 45–70 min => Amber; >= 71 min => Green

function addMinutes(isoUtc: string, minutes: number): string {
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid ISO timestamp: ${isoUtc}`);
  }
  return new Date(date.getTime() + minutes * MS_PER_MINUTE).toISOString();
}

function diffMinutes(startIso: string, endIso: string): number {
  const start = new Date(startIso).getTime();
  const end = new Date(endIso).getTime();
  if (Number.isNaN(start) || Number.isNaN(end)) {
    throw new Error(`Invalid ISO timestamp pair: ${startIso} -> ${endIso}`);
  }
  return Math.round((end - start) / MS_PER_MINUTE);
}

export function formatMinutesCompact(minutes: number): string {
  const abs = Math.max(0, Math.round(minutes));
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

/**
 * Compute estimated times, effective delays, and real-time schedule progress
 * for every leg in a journey based on actual live timestamps.
 * Prefer an event-specific delay when an estimate still equals schedule.
 * Older saved trips only have the combined delayMinutes field.
 */
export function computeJourneyLegs(
  legs: FlightLeg[],
  nowMs: number = Date.now()
): ComputedLeg[] {
  return legs.map((leg) => {
    const depDiffFromApi = leg.estimatedDepartureUtc
      ? diffMinutes(leg.scheduledDepartureUtc, leg.estimatedDepartureUtc)
      : 0;
    const arrDiffFromApi = leg.estimatedArrivalUtc
      ? diffMinutes(leg.scheduledArrivalUtc, leg.estimatedArrivalUtc)
      : 0;

    const estimatedDepartureUtc =
      leg.estimatedDepartureUtc && depDiffFromApi !== 0
        ? leg.estimatedDepartureUtc
        : addMinutes(leg.scheduledDepartureUtc, leg.departureDelayMinutes ?? leg.delayMinutes);

    const estimatedArrivalUtc =
      leg.estimatedArrivalUtc && arrDiffFromApi !== 0
        ? leg.estimatedArrivalUtc
        : addMinutes(leg.scheduledArrivalUtc, leg.arrivalDelayMinutes ?? leg.delayMinutes);

    const beforeDeparture = ["scheduled", "boarding", "delayed"].includes(leg.status);
    const effectiveDelayMinutes = Math.max(0,
      beforeDeparture ? diffMinutes(leg.scheduledDepartureUtc, estimatedDepartureUtc) : 0,
      diffMinutes(leg.scheduledArrivalUtc, estimatedArrivalUtc)
    );

    const durationMinutes = Math.max(
      1,
      diffMinutes(estimatedDepartureUtc, estimatedArrivalUtc)
    );

    const depMs = new Date(estimatedDepartureUtc).getTime();
    const arrMs = new Date(estimatedArrivalUtc).getTime();

    let progress = 0;
    if (leg.status === "landed") {
      progress = 1;
    } else if (leg.status === "in_flight" && arrMs > depMs) {
      progress = Math.min(0.99, Math.max(0.01, (nowMs - depMs) / (arrMs - depMs)));
    }

    return {
      ...leg,
      livePosition: leg.livePosition && nowMs - Date.parse(leg.livePosition.updatedAtUtc) < 120_000
        ? leg.livePosition : undefined,
      effectiveDelayMinutes,
      estimatedDepartureUtc,
      estimatedArrivalUtc,
      durationMinutes,
      progress,
    };
  });
}

/**
 * Assess connection buffer between consecutive single-ticket legs:
 * - Cancelled => "cancelled" (Red)
 * - < 45 min  => "missed" (Red)
 * - 45–70 min => "tight" (Amber)
 * - >= 71 min => "safe" (Green)
 */
export function assessConnections(
  computedLegs: ComputedLeg[]
): ConnectionAssessment[] {
  if (computedLegs.length < 2) {
    return [];
  }

  const assessments: ConnectionAssessment[] = [];

  for (let i = 0; i < computedLegs.length - 1; i++) {
    const inbound = computedLegs[i];
    const outbound = computedLegs[i + 1];

    const airportIata = inbound.destinationIata;
    const toAirportIata = outbound.originIata;
    const airportChange = airportIata !== toAirportIata;

    const hub = resolveAirport(airportIata, inbound);
    const originAirport = resolveAirport(inbound.originIata, inbound);
    const nextDestAirport = resolveAirport(outbound.destinationIata, outbound);

    const terminalChange =
      !airportChange &&
      inbound.arrivalTerminal !== "Terminal TBD" &&
      outbound.departureTerminal !== "Terminal TBD" &&
      inbound.arrivalTerminal.trim().toLowerCase() !==
        outbound.departureTerminal.trim().toLowerCase();

    const hubIsUs =
      hub?.countryCode?.toUpperCase() === "US" ||
      hub?.country.toLowerCase() === "united states";

    const schengenCrossing: SchengenCrossing = airportChange
      ? "none"
      : getSchengenCrossing(originAirport, hub, nextDestAirport);

    const isUsOrDomesticEntry = Boolean(
      originAirport &&
        hub &&
        !isSameCountry(originAirport, hub) &&
        (hubIsUs || (nextDestAirport && isSameCountry(nextDestAirport, hub)))
    );

    const isInternationalTransfer =
      isUsOrDomesticEntry || schengenCrossing !== "none";

    const scheduledLayoverMinutes = diffMinutes(
      inbound.scheduledArrivalUtc,
      outbound.scheduledDepartureUtc
    );
    const effectiveBufferMinutes = diffMinutes(
      inbound.estimatedArrivalUtc,
      outbound.estimatedDepartureUtc
    );

    const { riskLevel, headline } = classifyBuffer(
      inbound.status,
      outbound.status,
      effectiveBufferMinutes,
      airportChange
    );

    assessments.push({
      fromLegId: inbound.id,
      toLegId: outbound.id,
      airportIata,
      toAirportIata: airportChange ? toAirportIata : undefined,
      airportChange,
      scheduledLayoverMinutes,
      effectiveBufferMinutes,
      terminalChange,
      fromTerminal: inbound.arrivalTerminal,
      toTerminal: outbound.departureTerminal,
      fromGate: inbound.arrivalGate,
      toGate: outbound.departureGate,
      isInternationalTransfer,
      schengenCrossing,
      riskLevel,
      headline,
    });
  }

  return assessments;
}

function classifyBuffer(
  inboundStatus: FlightLeg["status"],
  outboundStatus: FlightLeg["status"],
  effectiveBufferMinutes: number,
  airportChange: boolean
): {
  riskLevel: ConnectionRiskLevel;
  headline: string;
} {
  if (inboundStatus === "cancelled" || outboundStatus === "cancelled") {
    return {
      riskLevel: "cancelled",
      headline: "Cancelled",
    };
  }

  for (const status of [inboundStatus, outboundStatus]) {
    if (status === "diverted" || status === "incident") {
      return { riskLevel: "at_risk", headline: status === "diverted" ? "Diverted" : "Incident" };
    }
  }
  if (airportChange) return { riskLevel: "at_risk", headline: "Airport change" };

  if (effectiveBufferMinutes < BUFFER_RED_MAX_EXCLUSIVE) {
    return {
      riskLevel: "missed",
      headline: `${effectiveBufferMinutes} min`,
    };
  }

  if (effectiveBufferMinutes < BUFFER_AMBER_MAX_EXCLUSIVE) {
    return {
      riskLevel: "tight",
      headline: `${effectiveBufferMinutes} min`,
    };
  }

  return {
    riskLevel: "safe",
    headline: `${effectiveBufferMinutes} min`,
  };
}

/** Return the highest-severity risk level across all connections in a journey. */
export function getWorstConnectionRisk(
  assessments: ConnectionAssessment[]
): ConnectionAssessment | null {
  if (assessments.length === 0) return null;

  const severity: Record<ConnectionRiskLevel, number> = {
    safe: 0,
    tight: 1,
    at_risk: 2,
    missed: 3,
    cancelled: 4,
  };

  return assessments.reduce((worst, current) =>
    severity[current.riskLevel] > severity[worst.riskLevel] ? current : worst
  );
}
