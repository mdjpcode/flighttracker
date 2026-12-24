import { getSchengenCrossing, isSameCountry, resolveAirport } from "./airports";
import type {
  ComputedLeg,
  ConnectionAssessment,
  ConnectionRiskLevel,
  FlightLeg,
  SchengenCrossing,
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
 * If a provider reports `delayMinutes > 0` while leaving `estimated === scheduled`,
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

export interface AssessConnectionsOptions {
  separateTickets?: boolean;
}

/**
 * Assess connection risk between consecutive legs, factoring in:
 * - Schengen external border crossings (e.g. MAN ↔ AMS/CPH ↔ PLQ)
 * - Copenhagen transfer security re-check when arriving from non-Schengen (UK)
 * - Single ticket vs separate tickets (bag collection & re-check)
 * - Airport changes and terminal changes
 */
export function assessConnections(
  computedLegs: ComputedLeg[],
  options: AssessConnectionsOptions = {}
): ConnectionAssessment[] {
  if (computedLegs.length < 2) {
    return [];
  }

  const separateTickets = Boolean(options.separateTickets);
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

    // CPH requires non-Schengen arrivals (including UK) to clear transfer security before proceeding.
    const cphInboundSecurity =
      !airportChange &&
      airportIata === "CPH" &&
      schengenCrossing === "entering";

    const securityRecheckRequired = separateTickets || cphInboundSecurity;

    const baseMctMinutes = hub?.defaultMctMinutes ?? 45;
    const airportChangePenalty = airportChange ? 90 : 0;
    const terminalPenalty = terminalChange
      ? hub?.terminalChangeExtraMinutes ?? 20
      : 0;
    const borderExtraMinutes = isInternationalTransfer
      ? hub?.internationalExtraMinutes ?? 25
      : 0;
    // Avoid double-counting security re-check when separate-ticket buffer already covers it.
    const securityExtraMinutes =
      cphInboundSecurity && !separateTickets ? 15 : 0;
    const separateTicketExtraMinutes =
      separateTickets && !airportChange ? 90 : 0;

    const minimumConnectionMinutes =
      baseMctMinutes +
      airportChangePenalty +
      terminalPenalty +
      borderExtraMinutes +
      securityExtraMinutes +
      separateTicketExtraMinutes;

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
      schengenCrossing,
      securityExtraMinutes,
      separateTickets,
      airportIata,
      toTerminal: outbound.departureTerminal,
      toGate: outbound.departureGate,
    });

    const transferNote = airportChange
      ? `Ground transfer required: ${airportIata} → ${toAirportIata}`
      : schengenCrossing === "entering"
        ? `Entering Schengen · passport control${cphInboundSecurity ? " + security" : ""}`
        : schengenCrossing === "exiting"
          ? "Exiting Schengen · passport control"
          : terminalChange
            ? hub?.transferNote ?? "Inter-terminal transfer"
            : inbound.arrivalTerminal === "Terminal TBD"
              ? hub?.transferNote ?? "Check airport screens for gate"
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
      baseMctMinutes,
      borderExtraMinutes,
      securityExtraMinutes,
      separateTicketExtraMinutes,
      terminalChange,
      fromTerminal: inbound.arrivalTerminal,
      toTerminal: outbound.departureTerminal,
      fromGate: inbound.arrivalGate,
      toGate: outbound.departureGate,
      transferNote,
      isInternationalTransfer,
      schengenCrossing,
      securityRecheckRequired,
      separateTickets,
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
  schengenCrossing: SchengenCrossing;
  securityExtraMinutes: number;
  separateTickets: boolean;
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
    schengenCrossing,
    securityExtraMinutes,
    separateTickets,
    airportIata,
    toTerminal,
    toGate,
  } = input;

  if (inboundStatus === "cancelled" || outboundStatus === "cancelled") {
    return {
      riskLevel: "cancelled",
      headline: "FLIGHT CANCELLED",
      detail: `Rebooking needed at ${airportIata}. Contact the airline as soon as possible.`,
    };
  }

  const gateCloseThreshold = airportChange || separateTickets ? 45 : 15;
  const marginOverMct = effectiveBufferMinutes - minimumConnectionMinutes;
  const bufferLabel = formatMinutesCompact(effectiveBufferMinutes);
  const minLabel = formatMinutesCompact(minimumConnectionMinutes);

  const reasonParts: string[] = [];
  if (schengenCrossing === "entering") {
    reasonParts.push("Schengen entry passport control");
  } else if (schengenCrossing === "exiting") {
    reasonParts.push("Schengen exit passport control");
  } else if (isInternationalTransfer) {
    reasonParts.push("customs & passport control");
  }
  if (securityExtraMinutes > 0) reasonParts.push("transfer security");
  if (separateTickets && !airportChange) reasonParts.push("bag collection & re-check");
  if (terminalChange) reasonParts.push(`terminal change to ${toTerminal}`);
  const reasonSuffix = reasonParts.length > 0 ? ` (${reasonParts.join(" + ")})` : "";

  if (effectiveBufferMinutes < gateCloseThreshold) {
    return {
      riskLevel: "missed",
      headline:
        effectiveBufferMinutes <= 0
          ? `MISSED · ${formatMinutesCompact(Math.abs(effectiveBufferMinutes))} past departure`
          : `LIKELY MISSED · ${bufferLabel} left`,
      detail: airportChange
        ? `Not enough time to transfer from ${airportIata} to ${toAirportIata}. Contact airline immediately.`
        : separateTickets
          ? `Below ${gateCloseThreshold}m needed to collect bags and check in again at ${airportIata}.`
          : `Below ${gateCloseThreshold}m gate-close cutoff at ${airportIata}. Speak to staff for rebooking options.`,
    };
  }

  if (marginOverMct < -10) {
    return {
      riskLevel: "at_risk",
      headline: `AT RISK · ${bufferLabel} buffer`,
      detail: airportChange
        ? `Very tight self-transfer between ${airportIata} and ${toAirportIata} (allow ${minLabel}).`
        : `Below ${minLabel} recommended at ${airportIata}${reasonSuffix}. Head straight off the plane and ask staff for fast-track help if available.`,
    };
  }

  if (marginOverMct < 20) {
    const gateNote = toGate !== "TBD" ? ` to Gate ${toGate}` : "";
    return {
      riskLevel: "tight",
      headline: `TIGHT · ${bufferLabel} buffer`,
      detail: airportChange
        ? `Allow plenty of time for ground transfer ${airportIata} → ${toAirportIata} (recommended: ${minLabel}).`
        : `Go straight${gateNote} after landing at ${airportIata}${reasonSuffix}. Recommended minimum: ${minLabel}.`,
    };
  }

  return {
    riskLevel: "safe",
    headline: `LIKELY SAFE · ${bufferLabel} buffer`,
    detail: airportChange
      ? `Comfortable transfer window ${airportIata} → ${toAirportIata} (${marginOverMct}m above ${minLabel} minimum).`
      : `Comfortable time at ${airportIata}${reasonSuffix} — ${formatMinutesCompact(marginOverMct)} above the ${minLabel} recommended minimum.`,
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
