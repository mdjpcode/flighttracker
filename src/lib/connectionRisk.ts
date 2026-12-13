import { getAirport } from "./airports";
import type {
  ComputedLeg,
  ConnectionAssessment,
  ConnectionRiskLevel,
  FlightLeg,
} from "./types";

const MS_PER_MINUTE = 60_000;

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

/**
 * Compute estimated times and effective delays for every leg in a journey.
 * `simulatedDelayOverrides` maps leg.id -> extra delay minutes (can be negative for early arrival).
 */
export function computeJourneyLegs(
  legs: FlightLeg[],
  simulatedDelayOverrides: Record<string, number> = {}
): ComputedLeg[] {
  return legs.map((leg) => {
    const extraDelay = simulatedDelayOverrides[leg.id] ?? 0;
    const effectiveDelayMinutes = leg.delayMinutes + extraDelay;
    const estimatedDepartureUtc = addMinutes(
      leg.scheduledDepartureUtc,
      effectiveDelayMinutes
    );
    const estimatedArrivalUtc = addMinutes(
      leg.scheduledArrivalUtc,
      effectiveDelayMinutes
    );
    const durationMinutes = Math.max(
      1,
      diffMinutes(leg.scheduledDepartureUtc, leg.scheduledArrivalUtc)
    );

    return {
      ...leg,
      effectiveDelayMinutes,
      estimatedDepartureUtc,
      estimatedArrivalUtc,
      durationMinutes,
    };
  });
}

/**
 * Assess connection risk between consecutive legs, factoring in airport MCT,
 * terminal change, and international immigration/customs transfer.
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
    const hub = getAirport(airportIata);
    const originAirport = getAirport(inbound.originIata);
    const nextDestAirport = getAirport(outbound.destinationIata);

    const terminalChange =
      inbound.arrivalTerminal.trim().toLowerCase() !==
      outbound.departureTerminal.trim().toLowerCase();

    const isInternationalTransfer = Boolean(
      originAirport &&
        hub &&
        originAirport.country !== hub.country &&
        nextDestAirport &&
        nextDestAirport.country === hub.country
    );

    const baseMct = hub?.defaultMctMinutes ?? 45;
    const terminalPenalty = terminalChange
      ? hub?.terminalChangeExtraMinutes ?? 20
      : 0;
    const intlPenalty = isInternationalTransfer
      ? hub?.internationalExtraMinutes ?? 25
      : 0;
    const minimumConnectionMinutes = baseMct + terminalPenalty + intlPenalty;

    const scheduledLayoverMinutes = diffMinutes(
      inbound.scheduledArrivalUtc,
      outbound.scheduledDepartureUtc
    );
    const effectiveBufferMinutes = diffMinutes(
      inbound.estimatedArrivalUtc,
      outbound.estimatedDepartureUtc
    );

    const { riskLevel, headline, detail } = classifyConnectionRisk({
      inboundStatus: inbound.status,
      outboundStatus: outbound.status,
      effectiveBufferMinutes,
      minimumConnectionMinutes,
      terminalChange,
      isInternationalTransfer,
      airportIata,
      toTerminal: outbound.departureTerminal,
      toGate: outbound.departureGate,
    });

    assessments.push({
      fromLegId: inbound.id,
      toLegId: outbound.id,
      airportIata,
      scheduledLayoverMinutes,
      effectiveBufferMinutes,
      minimumConnectionMinutes,
      terminalChange,
      fromTerminal: inbound.arrivalTerminal,
      toTerminal: outbound.departureTerminal,
      fromGate: inbound.arrivalGate,
      toGate: outbound.departureGate,
      transferNote: terminalChange
        ? hub?.transferNote ?? "Inter-terminal transfer"
        : `Same terminal (${inbound.arrivalTerminal})`,
      isInternationalTransfer,
      riskLevel,
      headline,
      detail,
    });
  }

  return assessments;
}

interface ClassifyInput {
  inboundStatus: FlightLeg["status"];
  outboundStatus: FlightLeg["status"];
  effectiveBufferMinutes: number;
  minimumConnectionMinutes: number;
  terminalChange: boolean;
  isInternationalTransfer: boolean;
  airportIata: string;
  toTerminal: string;
  toGate: string;
}

function classifyConnectionRisk(input: ClassifyInput): {
  riskLevel: ConnectionRiskLevel;
  headline: string;
  detail: string;
} {
  const {
    inboundStatus,
    outboundStatus,
    effectiveBufferMinutes,
    minimumConnectionMinutes,
    terminalChange,
    isInternationalTransfer,
    airportIata,
    toTerminal,
    toGate,
  } = input;

  if (inboundStatus === "cancelled" || outboundStatus === "cancelled") {
    return {
      riskLevel: "cancelled",
      headline: "FLIGHT CANCELLED",
      detail: `Rebooking required at ${airportIata}. Contact airline immediately.`,
    };
  }

  // Boarding gates typically close 15 minutes before departure
  const gateCloseThreshold = 15;
  const marginOverMct = effectiveBufferMinutes - minimumConnectionMinutes;

  if (effectiveBufferMinutes < gateCloseThreshold) {
    return {
      riskLevel: "missed",
      headline:
        effectiveBufferMinutes <= 0
          ? `MISSED CONNECTION · ${Math.abs(effectiveBufferMinutes)}m past departure`
          : `LIKELY MISSED · ${effectiveBufferMinutes}m left`,
      detail: `Below 15m gate-close cutoff at ${airportIata}. Ask gate agent about next rebooking option.`,
    };
  }

  if (marginOverMct < -10) {
    return {
      riskLevel: "at_risk",
      headline: `AT RISK · ${effectiveBufferMinutes}m buffer`,
      detail: `Below ${minimumConnectionMinutes}m minimum for ${airportIata}${
        isInternationalTransfer ? " (incl. customs)" : ""
      }${terminalChange ? ` + terminal change to ${toTerminal}` : ""}.`,
    };
  }

  if (marginOverMct < 20) {
    return {
      riskLevel: "tight",
      headline: `TIGHT CONNECTION · ${effectiveBufferMinutes}m buffer`,
      detail: `Head straight to ${toTerminal} Gate ${toGate}${
        terminalChange ? " via terminal transit" : ""
      }. Minimum recommended: ${minimumConnectionMinutes}m.`,
    };
  }

  return {
    riskLevel: "safe",
    headline: `SAFE CONNECTION · ${effectiveBufferMinutes}m buffer`,
    detail: `Comfortable transfer at ${airportIata} (${marginOverMct}m above ${minimumConnectionMinutes}m minimum).`,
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
