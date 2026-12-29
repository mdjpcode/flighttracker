import { resolveAirport } from "./airports";
import { formatMinutesCompact } from "./connectionRisk";
import { isKnownGate } from "./cphTransfer";
import type { ComputedLeg, ConnectionAssessment } from "./types";

export interface WhatsAppSummaryOptions {
  /** Optional reference clock for layover departure countdowns. */
  nowMs?: number;
}

function formatLocalTimeWithTz(iso: string, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "--:--";

  const effectiveTz = timeZone || "UTC";
  try {
    const time = date.toLocaleTimeString("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: effectiveTz,
    });
    const tzParts = new Intl.DateTimeFormat("en-GB", {
      timeZone: effectiveTz,
      timeZoneName: "short",
    }).formatToParts(date);
    const tzLabel =
      tzParts.find((p) => p.type === "timeZoneName")?.value ?? effectiveTz;
    return `${time} ${tzLabel}`;
  } catch {
    const time = date.toLocaleTimeString("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "UTC",
    });
    return `${time} UTC`;
  }
}

function getLegOriginTz(leg: ComputedLeg): string | undefined {
  return leg.originTimezone ?? resolveAirport(leg.originIata, leg)?.timezone;
}

function getLegDestTz(leg: ComputedLeg): string | undefined {
  return leg.destinationTimezone ?? resolveAirport(leg.destinationIata, leg)?.timezone;
}

function buildRouteLine(legs: ReadonlyArray<ComputedLeg>): string {
  if (legs.length === 0) return "";
  const codes: string[] = [legs[0].originIata];
  for (let i = 0; i < legs.length; i++) {
    const prev = legs[i - 1];
    if (prev && prev.destinationIata !== legs[i].originIata) {
      codes.push(legs[i].originIata);
    }
    codes.push(legs[i].destinationIata);
  }
  return codes.join(" → ");
}

function formatGateParen(gate?: string): string {
  return isKnownGate(gate) ? ` (Gate ${gate!.trim()})` : "";
}

function formatDelayPhrase(leg: ComputedLeg, capitalize = false): string {
  const phrase =
    leg.effectiveDelayMinutes > 0
      ? `delayed +${leg.effectiveDelayMinutes}m`
      : "on time";
  return capitalize ? phrase.charAt(0).toUpperCase() + phrase.slice(1) : phrase;
}

function describePreDepartureStatus(leg: ComputedLeg): string {
  if (leg.status === "boarding") {
    return `Boarding, ${formatDelayPhrase(leg)}`;
  }
  if (leg.status === "delayed" && !leg.effectiveDelayMinutes) return "Delayed";
  return formatDelayPhrase(leg, true);
}

function formatRemainingTime(leg: ComputedLeg): string | null {
  if (leg.progress <= 0 || leg.progress >= 1) return null;
  const remainingMinutes = Math.max(
    1,
    Math.round(leg.durationMinutes * (1 - leg.progress))
  );
  return formatMinutesCompact(remainingMinutes);
}

function formatCountdownToDeparture(
  departureIso: string,
  nowMs?: number
): string | null {
  if (nowMs === undefined || !Number.isFinite(nowMs)) return null;
  const depMs = new Date(departureIso).getTime();
  if (!Number.isFinite(depMs)) return null;
  const minsLeft = Math.round((depMs - nowMs) / 60_000);
  if (minsLeft <= 0 || minsLeft > 24 * 60) return null;
  return formatMinutesCompact(minsLeft);
}

function buildArrivalLine(finalLeg: ComputedLeg, includeDelay: boolean): string {
  const landText = formatLocalTimeWithTz(
    finalLeg.estimatedArrivalUtc,
    getLegDestTz(finalLeg)
  );
  const extras: string[] = [];
  if (includeDelay && finalLeg.effectiveDelayMinutes > 0) {
    extras.push(`+${finalLeg.effectiveDelayMinutes}m delayed`);
  }
  if (finalLeg.arrivalBaggage) {
    extras.push(`Belt ${finalLeg.arrivalBaggage}`);
  }
  const suffix = extras.length > 0 ? ` (${extras.join(", ")})` : "";
  return `Expected to land at ${finalLeg.destinationIata} at ${landText} local time${suffix}`;
}

/**
 * Format a compact plain-text WhatsApp status summary tailored automatically
 * to the current journey phase:
 * 1. Pre-departure
 * 2. Leg 1 airborne
 * 3. Layover at the transfer hub
 * 4. Final leg airborne (pickup mode)
 * 5. Final leg landed
 * 6. Disruption (tight/missed connection or cancelled)
 */
export function buildWhatsAppSummaryText(
  legs: ReadonlyArray<ComputedLeg>,
  worstRisk: ConnectionAssessment | null,
  options: WhatsAppSummaryOptions = {}
): string {
  if (legs.length === 0) return "";

  const routeLine = buildRouteLine(legs);
  const firstLeg = legs[0];
  const finalLeg = legs[legs.length - 1];
  const isMultiLeg = legs.length > 1;

  // Scenario 6a: Cancelled flight or connection
  const hasCancelledLeg = legs.some((leg) => leg.status === "cancelled");
  if (hasCancelledLeg || worstRisk?.riskLevel === "cancelled") {
    const lines = [`⚠️ ${routeLine}`];
    if (!isMultiLeg) {
      lines.push(`Flight (${firstLeg.flightNumber}): Cancelled`);
      return lines.join("\n");
    }

    legs.forEach((leg, idx) => {
      if (leg.status !== "cancelled") return;
      const label =
        idx === 0
          ? "First leg"
          : idx === legs.length - 1
            ? "Final leg"
            : `Leg ${idx + 1}`;
      lines.push(`${label} (${leg.flightNumber}): Cancelled`);
    });

    if (worstRisk) {
      lines.push(`Connection now: Cancelled at ${worstRisk.airportIata}`);
    }
    return lines.join("\n");
  }

  const disruption = legs.find(l => l.status === "diverted" || l.status === "incident");
  if (disruption) {
    return `⚠️ ${routeLine}\n${disruption.flightNumber}: ${disruption.status}. Check with the airline for updated travel plans.`;
  }

  // Scenario 5: Final leg landed
  if (finalLeg.status === "landed") {
    const landText = formatLocalTimeWithTz(
      finalLeg.estimatedArrivalUtc,
      getLegDestTz(finalLeg)
    );
    const delayNote =
      finalLeg.effectiveDelayMinutes > 0
        ? ` (+${finalLeg.effectiveDelayMinutes}m delayed)`
        : "";
    const beltNote = finalLeg.arrivalBaggage ? ` · Belt ${finalLeg.arrivalBaggage}` : "";
    return [
      routeLine,
      `Landed at ${finalLeg.destinationIata} at ${landText} local time${delayNote}${beltNote}`,
    ].join("\n");
  }

  // Scenario 4: Final leg airborne (pickup mode)
  if (finalLeg.status === "in_flight") {
    const remaining = formatRemainingTime(finalLeg);
    const remainingText = remaining ? ` · ~${remaining} left` : "";
    return [
      routeLine,
      `${finalLeg.flightNumber} is in the air (${formatDelayPhrase(finalLeg)})${remainingText}`,
      buildArrivalLine(finalLeg, false),
    ].join("\n");
  }

  if (worstRisk?.airportChange) {
    return `⚠️ ${routeLine}\nAirport change: ${worstRisk.airportIata} → ${worstRisk.toAirportIata}. Allow for ground transport.`;
  }

  // Scenario 6b: Tight or missed connection (before final leg departs)
  if (
    isMultiLeg &&
    worstRisk &&
    (worstRisk.riskLevel === "missed" || worstRisk.riskLevel === "at_risk")
  ) {
    const depText = formatLocalTimeWithTz(
      finalLeg.estimatedDepartureUtc,
      getLegOriginTz(finalLeg)
    );
    const cause =
      firstLeg.effectiveDelayMinutes > 0
        ? ` (${firstLeg.flightNumber} delayed +${firstLeg.effectiveDelayMinutes}m)`
        : "";
    const bufferLine =
      worstRisk.effectiveBufferMinutes < 0
        ? `Missed connection: ${Math.abs(worstRisk.effectiveBufferMinutes)} min short at ${worstRisk.airportIata}${cause}`
        : `Connection at risk: ${worstRisk.effectiveBufferMinutes} min at ${worstRisk.airportIata}${cause}`;
    const gateNote = formatGateParen(finalLeg.departureGate);
    const nextLine =
      firstLeg.status === "landed"
        ? `Next leg (${finalLeg.flightNumber}): ${describePreDepartureStatus(finalLeg)} · dep ${depText}${gateNote}`
        : `Departs ${worstRisk.airportIata} on ${finalLeg.flightNumber} at ${depText}${gateNote} · will update after landing`;

    return [`⚠️ ${routeLine}`, bufferLine, nextLine].join("\n");
  }

  // Scenario 3: During the layover (Leg 1 landed, onward leg not yet airborne)
  if (isMultiLeg && firstLeg.status === "landed") {
    const nextLeg = legs.find((leg) => leg.status !== "landed") ?? finalLeg;
    const depText = formatLocalTimeWithTz(
      nextLeg.estimatedDepartureUtc,
      getLegOriginTz(nextLeg)
    );
    const countdown = formatCountdownToDeparture(
      nextLeg.estimatedDepartureUtc,
      options.nowMs
    );
    const countdownNote = countdown ? ` (in ${countdown})` : "";
    const gateNote = formatGateParen(nextLeg.departureGate);
    return [
      routeLine,
      `Landed at ${firstLeg.destinationIata} · Next leg (${nextLeg.flightNumber}): ${describePreDepartureStatus(nextLeg)}`,
      `Departs ${depText}${countdownNote}${gateNote}`,
      buildArrivalLine(finalLeg, nextLeg.id !== finalLeg.id),
    ].join("\n");
  }

  // Scenario 2: Leg 1 airborne on a multi-leg journey
  if (isMultiLeg && firstLeg.status === "in_flight") {
    const hubArrText = formatLocalTimeWithTz(
      firstLeg.estimatedArrivalUtc,
      getLegDestTz(firstLeg)
    );
    const lines = [
      routeLine,
      `First leg (${firstLeg.flightNumber}): In flight, ${formatDelayPhrase(firstLeg)} · arr ${hubArrText}`,
    ];
    if (worstRisk) {
      lines.push(
        `Connection now: ${worstRisk.effectiveBufferMinutes} min at ${worstRisk.airportIata}${formatGateParen(worstRisk.toGate)}`
      );
    }
    lines.push(buildArrivalLine(finalLeg, true));
    return lines.join("\n");
  }

  // Scenario 1: Pre-departure (single or multi-leg)
  const firstDepText = formatLocalTimeWithTz(
    firstLeg.estimatedDepartureUtc,
    getLegOriginTz(firstLeg)
  );
  if (!isMultiLeg) {
    return [
      routeLine,
      `Flight (${firstLeg.flightNumber}): ${describePreDepartureStatus(firstLeg)} · dep ${firstDepText}${formatGateParen(firstLeg.departureGate)}`,
      buildArrivalLine(finalLeg, false),
    ].join("\n");
  }

  const lines = [
    routeLine,
    `First leg (${firstLeg.flightNumber}): ${describePreDepartureStatus(firstLeg)} · dep ${firstDepText}`,
  ];
  if (worstRisk) {
    lines.push(
      `Connection now: ${worstRisk.effectiveBufferMinutes} min at ${worstRisk.airportIata}${formatGateParen(worstRisk.toGate)}`
    );
  }
  lines.push(buildArrivalLine(finalLeg, true));
  return lines.join("\n");
}

/** Build an official WhatsApp click-to-chat deep link prefilled with the summary text. */
export function buildWhatsAppUrl(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}
