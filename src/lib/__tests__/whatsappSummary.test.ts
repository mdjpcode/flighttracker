import { describe, expect, it } from "vitest";
import { assessConnections, computeJourneyLegs } from "../connectionRisk";
import type { FlightLeg } from "../types";
import { buildWhatsAppSummaryText, buildWhatsAppUrl } from "../whatsappSummary";

function makeLeg(overrides: Partial<FlightLeg>): FlightLeg {
  return {
    id: "l-1",
    flightNumber: "KL1072",
    callsign: "KLM1072",
    airline: "KLM",
    aircraft: "E190",
    registration: "PH-EXA",
    originIata: "MAN",
    destinationIata: "AMS",
    originTimezone: "Europe/London",
    destinationTimezone: "Europe/Amsterdam",
    scheduledDepartureUtc: "2026-12-24T06:30:00.000Z",
    scheduledArrivalUtc: "2026-12-24T07:55:00.000Z",
    departureTerminal: "Terminal 2",
    departureGate: "A12",
    arrivalTerminal: "Terminal 1",
    arrivalGate: "B18",
    status: "scheduled",
    delayMinutes: 0,
    cruiseAltitudeFt: 35000,
    cruiseSpeedKts: 440,
    ...overrides,
  };
}

function makeSecondLeg(overrides: Partial<FlightLeg> = {}): FlightLeg {
  return makeLeg({
    id: "l-2",
    flightNumber: "BT342",
    originIata: "AMS",
    destinationIata: "PLQ",
    originTimezone: "Europe/Amsterdam",
    destinationTimezone: "Europe/Vilnius",
    scheduledDepartureUtc: "2026-12-24T09:20:00.000Z", // 10:20 CET
    scheduledArrivalUtc: "2026-12-24T11:45:00.000Z", // 13:45 EET
    departureGate: "C9",
    arrivalGate: "2",
    ...overrides,
  });
}

describe("whatsappSummary auto-detected scenarios", () => {
  it("1. formats pre-departure multi-leg status (on time and delayed)", () => {
    const onTimeLegs = computeJourneyLegs([
      makeLeg({ id: "l-1" }),
      makeSecondLeg({ arrivalBaggage: "4" }),
    ]);
    const [onTimeConn] = assessConnections(onTimeLegs);
    const onTimeText = buildWhatsAppSummaryText(onTimeLegs, onTimeConn);

    expect(onTimeText).toBe(
      [
        "MAN → AMS → PLQ",
        "First leg (KL1072): On time · dep 06:30 GMT",
        "Connection now: 85 min at AMS (Gate C9)",
        "Expected to land at PLQ at 13:45 EET local time (Belt 4)",
      ].join("\n")
    );

    const url = buildWhatsAppUrl(onTimeText);
    expect(url.startsWith("https://wa.me/?text=")).toBe(true);
    expect(decodeURIComponent(url.replace("https://wa.me/?text=", ""))).toBe(
      onTimeText
    );

    const delayedLegs = computeJourneyLegs([
      makeLeg({ id: "l-1", delayMinutes: 15, status: "delayed" }),
      makeSecondLeg({ departureGate: "TBD" }),
    ]);
    const [delayedConn] = assessConnections(delayedLegs);
    const delayedText = buildWhatsAppSummaryText(delayedLegs, delayedConn);
    expect(delayedText).toContain("First leg (KL1072): Delayed +15m · dep 06:45 GMT");
    expect(delayedText).toContain("Connection now: 70 min at AMS");
    expect(delayedText).not.toContain("Gate TBD");
  });

  it("2. formats leg 1 airborne with hub ETA, buffer, and transfer gate", () => {
    const nowMs = new Date("2026-12-24T07:15:00.000Z").getTime();
    const legs = computeJourneyLegs(
      [
        makeLeg({ id: "l-1", status: "in_flight", delayMinutes: 15 }),
        makeSecondLeg(),
      ],
      nowMs
    );
    const [conn] = assessConnections(legs);
    const text = buildWhatsAppSummaryText(legs, conn, { nowMs });

    expect(text).toBe(
      [
        "MAN → AMS → PLQ",
        "First leg (KL1072): In flight, delayed +15m · arr 09:10 CET",
        "Connection now: 70 min at AMS (Gate C9)",
        "Expected to land at PLQ at 13:45 EET local time",
      ].join("\n")
    );
  });

  it("3. formats layover phase with next-leg status, countdown, and departure gate", () => {
    const nowMs = new Date("2026-12-24T08:05:00.000Z").getTime();
    const legs = computeJourneyLegs(
      [
        makeLeg({ id: "l-1", status: "landed" }),
        makeSecondLeg({ status: "boarding" }),
      ],
      nowMs
    );
    const [conn] = assessConnections(legs);
    const text = buildWhatsAppSummaryText(legs, conn, { nowMs });

    expect(text).toBe(
      [
        "MAN → AMS → PLQ",
        "Landed at AMS · Next leg (BT342): Boarding, on time",
        "Departs 10:20 CET (in 1h 15m) (Gate C9)",
        "Expected to land at PLQ at 13:45 EET local time",
      ].join("\n")
    );
  });

  it("4. formats final leg airborne pickup mode without leg 1 or connection clutter", () => {
    const nowMs = new Date("2026-12-24T11:03:00.000Z").getTime();
    const legs = computeJourneyLegs(
      [
        makeLeg({ id: "l-1", status: "landed" }),
        makeSecondLeg({ status: "in_flight", arrivalBaggage: "4" }),
      ],
      nowMs
    );
    const [conn] = assessConnections(legs);
    const text = buildWhatsAppSummaryText(legs, conn, { nowMs });

    expect(text).not.toContain("First leg");
    expect(text).not.toContain("Connection now");
    expect(text).toBe(
      [
        "MAN → AMS → PLQ",
        "BT342 is in the air (on time) · ~42m left",
        "Expected to land at PLQ at 13:45 EET local time (Belt 4)",
      ].join("\n")
    );
  });

  it("5. formats final leg landed message with delay note and baggage belt", () => {
    const legs = computeJourneyLegs([
      makeLeg({ id: "l-1", status: "landed" }),
      makeSecondLeg({
        status: "landed",
        delayMinutes: 12,
        arrivalBaggage: "4",
      }),
    ]);
    const [conn] = assessConnections(legs);
    const text = buildWhatsAppSummaryText(legs, conn);

    expect(text).toBe(
      [
        "MAN → AMS → PLQ",
        "Landed at PLQ at 13:57 EET local time (+12m delayed) · Belt 4",
      ].join("\n")
    );
  });

  it("6. formats cancelled and tight/missed connection warnings", () => {
    const cancelledLegs = computeJourneyLegs([
      makeLeg({ id: "l-1", status: "cancelled" }),
      makeSecondLeg(),
    ]);
    const [cancelledConn] = assessConnections(cancelledLegs);
    expect(buildWhatsAppSummaryText(cancelledLegs, cancelledConn)).toBe(
      [
        "⚠️ MAN → AMS → PLQ",
        "First leg (KL1072): Cancelled",
        "Connection now: Cancelled at AMS",
      ].join("\n")
    );

    const tightLegs = computeJourneyLegs([
      makeLeg({
        id: "l-1",
        destinationIata: "CPH",
        destinationTimezone: "Europe/Copenhagen",
        delayMinutes: 55,
        status: "delayed",
      }),
      makeSecondLeg({
        flightNumber: "SK1234",
        originIata: "CPH",
        originTimezone: "Europe/Copenhagen",
      }),
    ]);
    const [tightConn] = assessConnections(tightLegs);
    expect(buildWhatsAppSummaryText(tightLegs, tightConn)).toBe(
      [
        "⚠️ MAN → CPH → PLQ",
        "Connection at risk: 30 min at CPH (KL1072 delayed +55m)",
        "Departs CPH on SK1234 at 10:20 CET (Gate C9) · will update after landing",
      ].join("\n")
    );

    const missedLegs = computeJourneyLegs([
      makeLeg({ id: "l-1", delayMinutes: 100, status: "delayed" }),
      makeSecondLeg(),
    ]);
    const [missedConn] = assessConnections(missedLegs);
    expect(buildWhatsAppSummaryText(missedLegs, missedConn)).toContain(
      "Missed connection: 15 min short at AMS (KL1072 delayed +100m)"
    );
  });

  it("handles single-leg journeys and empty input cleanly", () => {
    const singlePre = computeJourneyLegs([
      makeLeg({
        id: "direct",
        flightNumber: "FR123",
        originIata: "MAN",
        destinationIata: "PLQ",
        destinationTimezone: "Europe/Vilnius",
      }),
    ]);
    expect(buildWhatsAppSummaryText(singlePre, null)).toContain(
      "Flight (FR123): On time · dep 06:30 GMT (Gate A12)"
    );

    const singleCancelled = computeJourneyLegs([
      makeLeg({ id: "direct", flightNumber: "FR123", status: "cancelled" }),
    ]);
    expect(buildWhatsAppSummaryText(singleCancelled, null)).toBe(
      "⚠️ MAN → AMS\nFlight (FR123): Cancelled"
    );

    expect(buildWhatsAppSummaryText([], null)).toBe("");
  });
});
