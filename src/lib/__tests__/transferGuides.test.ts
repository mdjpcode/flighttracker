import { describe, expect, it } from "vitest";
import { assessConnections, computeJourneyLegs } from "../connectionRisk";
import { getTransferGuide, ROUTE_PRESETS } from "../transferGuides";
import type { FlightLeg } from "../types";

function makeLeg(overrides: Partial<FlightLeg>): FlightLeg {
  return {
    id: "leg",
    flightNumber: "KL1072",
    callsign: "KLM1072",
    airline: "KLM",
    aircraft: "E190",
    registration: "PH-EXA",
    originIata: "MAN",
    destinationIata: "AMS",
    scheduledDepartureUtc: "2026-12-24T06:00:00.000Z",
    scheduledArrivalUtc: "2026-12-24T07:20:00.000Z",
    departureTerminal: "Terminal 2",
    departureGate: "TBD",
    arrivalTerminal: "Terminal TBD",
    arrivalGate: "TBD",
    status: "scheduled",
    delayMinutes: 0,
    cruiseAltitudeFt: 35000,
    cruiseSpeedKts: 440,
    ...overrides,
  };
}

describe("transferGuides", () => {
  it("provides all four MAN ↔ PLQ route presets", () => {
    expect(ROUTE_PRESETS.map((p) => p.id)).toEqual([
      "man-ams-plq",
      "man-cph-plq",
      "plq-ams-man",
      "plq-cph-man",
    ]);
  });

  it("builds AMS outbound checklist with passport control, EES, Pier D note, and bag check", () => {
    const [conn] = assessConnections(
      computeJourneyLegs([
        makeLeg({ id: "l1", originIata: "MAN", destinationIata: "AMS" }),
        makeLeg({
          id: "l2",
          originIata: "AMS",
          destinationIata: "PLQ",
          scheduledDepartureUtc: "2026-12-24T09:00:00.000Z",
          scheduledArrivalUtc: "2026-12-24T11:10:00.000Z",
        }),
      ])
    );

    const guide = getTransferGuide(conn);
    expect(guide.hubIata).toBe("AMS");
    expect(guide.isUrgentPassport).toBe(true);
    expect(guide.steps.some((s) => s.title.toLowerCase().includes("passport"))).toBe(true);
    expect(guide.steps.some((s) => s.detail.includes("Pier D"))).toBe(true);
    expect(guide.bagBadge).toBe("Bags checked through");
    expect(guide.steps.some((s) => s.id === "ams-fasttrack")).toBe(true);
  });

  it("builds CPH outbound vs return guides accurately (security re-check only outbound)", () => {
    const [outConn] = assessConnections(
      computeJourneyLegs([
        makeLeg({ id: "o1", originIata: "MAN", destinationIata: "CPH" }),
        makeLeg({
          id: "o2",
          originIata: "CPH",
          destinationIata: "PLQ",
          scheduledDepartureUtc: "2026-12-24T10:00:00.000Z",
          scheduledArrivalUtc: "2026-12-24T11:10:00.000Z",
        }),
      ])
    );
    const outGuide = getTransferGuide(outConn);
    expect(outGuide.isSecurityRequired).toBe(true);
    expect(outGuide.securityBadge).toBe("Security re-check");
    expect(outGuide.steps.some((s) => s.detail.includes("no loudspeaker"))).toBe(true);

    const [inConn] = assessConnections(
      computeJourneyLegs([
        makeLeg({ id: "i1", originIata: "PLQ", destinationIata: "CPH" }),
        makeLeg({
          id: "i2",
          originIata: "CPH",
          destinationIata: "MAN",
          scheduledDepartureUtc: "2026-12-24T10:00:00.000Z",
          scheduledArrivalUtc: "2026-12-24T12:00:00.000Z",
        }),
      ])
    );
    const inGuide = getTransferGuide(inConn);
    expect(inGuide.isSecurityRequired).toBe(false);
    expect(inGuide.securityBadge).toBe("No security re-check");
  });

  it("switches bag step to collect & re-check on separate tickets", () => {
    const [conn] = assessConnections(
      computeJourneyLegs([
        makeLeg({ id: "l1", originIata: "MAN", destinationIata: "CPH" }),
        makeLeg({
          id: "l2",
          originIata: "CPH",
          destinationIata: "PLQ",
          scheduledDepartureUtc: "2026-12-24T11:00:00.000Z",
          scheduledArrivalUtc: "2026-12-24T12:10:00.000Z",
        }),
      ]),
      { separateTickets: true }
    );
    const guide = getTransferGuide(conn);
    expect(guide.bagBadge).toBe("Collect & re-check");
    expect(guide.steps.some((s) => s.title.includes("Collect checked bags"))).toBe(true);
  });
});
