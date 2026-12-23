import { isSameCountry, resolveAirport } from "./airports";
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
 * Compute estimated times, effective delays, and real-time schedule progress
 * for every leg in a journey based on actual live timestamps.
 * If AviationStack reports `delayMinutes > 0` while leaving `estimated === scheduled`,
 * apply `delayMinutes` so connection risk never underestimates delays.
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
        : addMinutes(leg.scheduledDepartureUtc, leg.delayMinutes);

    const estimatedArrivalUtc =
      leg.estimatedArrivalUtc && arrDiffFromApi !== 0
        ? leg.estimatedArrivalUtc
        : addMinutes(leg.scheduledArrivalUtc, leg.delayMinutes);

    const effectiveDelayMinutes = Math.max(
      0,
      leg.delayMinutes,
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
      effectiveDelayMinutes,
      estimatedDepartureUtc,
      estimatedArrivalUtc,
      durationMinutes,
      progress,
    };
  });
}

/**
 * Assess connection risk between consecutive legs, factoring in airport changes,
 * airport MCT, terminal change, and international immigration/customs transfer
 * (including US international-to-international transit).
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

    const isInternationalTransfer = Boolean(
      originAirport &&
        hub &&
        !isSameCountry(originAirport, hub) &&
        (hubIsUs || (nextDestAirport && isSameCountry(nextDestAirport, hub)))
    );

    const baseMct = hub?.defaultMctMinutes ?? 45;
    const airportChangePenalty = airportChange ? 90 : 0;
    const terminalPenalty = terminalChange
      ? hub?.terminalChangeExtraMinutes ?? 20
      : 0;
    const intlPenalty = isInternationalTransfer
      ? hub?.internationalExtraMinutes ?? 25
      : 0;
    const minimumConnectionMinutes =
      baseMct + airportChangePenalty + terminalPenalty + intlPenalty;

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
      airportChange,
      toAirportIata,
      terminalChange,
      isInternationalTransfer,
      airportIata,
      toTerminal: outbound.departureTerminal,
      toGate: outbound.departureGate,
    });

    const transferNote = airportChange
      ? `Ground transfer required: ${airportIata} → ${toAirportIata}`
      : terminalChange
        ? hub?.transferNote ?? "Inter-terminal transfer"
        : inbound.arrivalTerminal === "Terminal TBD"
          ? "Terminal not yet assigned"
          : `Same terminal (${inbound.arrivalTerminal})`;

    assessments.push({
      fromLegId: inbound.id,
      toLegId: outbound.id,
      airportIata,
      toAirportIata: airportChange ? toAirportIata : undefined,
      airportChange,
      scheduledLayoverMinutes,
      effectiveBufferMinutes,
      minimumConnectionMinutes,
      terminalChange,
      fromTerminal: inbound.arrivalTerminal,
      toTerminal: outbound.departureTerminal,
      fromGate: inbound.arrivalGate,
      toGate: outbound.departureGate,
      transferNote,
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
  airportChange: boolean;
  toAirportIata: string;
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
    airportChange,
    toAirportIata,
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

  const gateCloseThreshold = airportChange ? 45 : 15;
  const marginOverMct = effectiveBufferMinutes - minimumConnectionMinutes;

  if (effectiveBufferMinutes < gateCloseThreshold) {
    return {
      riskLevel: "missed",
      headline:
        effectiveBufferMinutes <= 0
          ? `MISSED CONNECTION · ${Math.abs(effectiveBufferMinutes)}m past departure`
          : `LIKELY MISSED · ${effectiveBufferMinutes}m left`,
      detail: airportChange
        ? `Insufficient time for airport transfer (${airportIata} → ${toAirportIata}). Contact airline immediately.`
        : `Below ${gateCloseThreshold}m gate-close cutoff at ${airportIata}. Ask gate agent about next rebooking option.`,
    };
  }

  if (marginOverMct < -10) {
    return {
      riskLevel: "at_risk",
      headline: `AT RISK · ${effectiveBufferMinutes}m buffer`,
      detail: airportChange
        ? `Tight self-transfer between ${airportIata} and ${toAirportIata} (recommended: ${minimumConnectionMinutes}m).`
        : `Below ${minimumConnectionMinutes}m minimum for ${airportIata}${
            isInternationalTransfer ? " (incl. customs)" : ""
          }${terminalChange ? ` + terminal change to ${toTerminal}` : ""}.`,
    };
  }

  if (marginOverMct < 20) {
    return {
      riskLevel: "tight",
      headline: `TIGHT CONNECTION · ${effectiveBufferMinutes}m buffer`,
      detail: airportChange
        ? `Allow plenty of time for ground transfer ${airportIata} → ${toAirportIata}. Minimum recommended: ${minimumConnectionMinutes}m.`
        : `Head straight to ${toTerminal} Gate ${toGate}${
            terminalChange ? " via terminal transit" : ""
          }. Minimum recommended: ${minimumConnectionMinutes}m.`,
    };
  }

  return {
    riskLevel: "safe",
    headline: `SAFE CONNECTION · ${effectiveBufferMinutes}m buffer`,
    detail: airportChange
      ? `Comfortable transfer window ${airportIata} → ${toAirportIata} (${marginOverMct}m above ${minimumConnectionMinutes}m minimum).`
      : `Comfortable transfer at ${airportIata} (${marginOverMct}m above ${minimumConnectionMinutes}m minimum).`,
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
