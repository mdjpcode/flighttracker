import { describe, expect, it } from "vitest";
import {
  assessConnections,
  computeJourneyLegs,
  getWorstConnectionRisk,
} from "../connectionRisk";
import type { FlightLeg } from "../types";

const BASE_LEGS: FlightLeg[] = [
  {
    id: "leg-1",
    flightNumber: "BA 117",
    callsign: "BAW117",
    airline: "British Airways",
    aircraft: "Airbus A350-1000",
    registration: "G-XWBA",
    originIata: "LHR",
    destinationIata: "JFK",
    scheduledDepartureUtc: "2026-12-13T08:30:00.000Z",
    scheduledArrivalUtc: "2026-12-13T16:10:00.000Z",
    departureTerminal: "Terminal 5",
    departureGate: "B38",
    arrivalTerminal: "Terminal 8",
    arrivalGate: "B14",
    status: "in_flight",
    delayMinutes: 0,
    cruiseAltitudeFt: 37000,
    cruiseSpeedKts: 486,
  },
  {
    id: "leg-2",
    flightNumber: "AA 1",
    callsign: "AAL1",
    airline: "American Airlines",
    aircraft: "Airbus A321T",
    registration: "N104NN",
    originIata: "JFK",
    destinationIata: "LAX",
    scheduledDepartureUtc: "2026-12-13T17:50:00.000Z", // 100m scheduled layover
    scheduledArrivalUtc: "2026-12-13T23:50:00.000Z",
    departureTerminal: "Terminal 8",
    departureGate: "B22",
    arrivalTerminal: "Terminal 4",
    arrivalGate: "42A",
    status: "scheduled",
    delayMinutes: 0,
    cruiseAltitudeFt: 36000,
    cruiseSpeedKts: 462,
  },
];

describe("connectionRisk engine", () => {
  it("returns empty assessments for empty or single-leg journeys", () => {
    expect(assessConnections([])).toEqual([]);
    const single = computeJourneyLegs([BASE_LEGS[0]]);
    expect(assessConnections(single)).toEqual([]);
    expect(getWorstConnectionRisk([])).toBeNull();
  });

  it("classifies buffer thresholds strictly (<45 red, 45-70 amber, >=71 green)", () => {
    const makePair = (layoverMinutes: number): FlightLeg[] => {
      const arrivalMs = new Date("2026-12-24T07:20:00.000Z").getTime();
      const depIso = new Date(arrivalMs + layoverMinutes * 60_000).toISOString();
      const arrIso = new Date(arrivalMs + (layoverMinutes + 130) * 60_000).toISOString();
      return [
        {
          ...BASE_LEGS[0],
          originIata: "MAN",
          destinationIata: "AMS",
          scheduledDepartureUtc: "2026-12-24T06:00:00.000Z",
          scheduledArrivalUtc: "2026-12-24T07:20:00.000Z",
        },
        {
          ...BASE_LEGS[1],
          originIata: "AMS",
          destinationIata: "PLQ",
          scheduledDepartureUtc: depIso,
          scheduledArrivalUtc: arrIso,
        },
      ];
    };

    const red44 = assessConnections(computeJourneyLegs(makePair(44)))[0];
    expect(red44.effectiveBufferMinutes).toBe(44);
    expect(red44.riskLevel).toBe("missed");
    expect(red44.headline).toBe("44 min");

    const amber45 = assessConnections(computeJourneyLegs(makePair(45)))[0];
    expect(amber45.effectiveBufferMinutes).toBe(45);
    expect(amber45.riskLevel).toBe("tight");
    expect(amber45.headline).toBe("45 min");

    const amber70 = assessConnections(computeJourneyLegs(makePair(70)))[0];
    expect(amber70.effectiveBufferMinutes).toBe(70);
    expect(amber70.riskLevel).toBe("tight");
    expect(amber70.headline).toBe("70 min");

    const green71 = assessConnections(computeJourneyLegs(makePair(71)))[0];
    expect(green71.effectiveBufferMinutes).toBe(71);
    expect(green71.riskLevel).toBe("safe");
    expect(green71.headline).toBe("71 min");

    const negative = assessConnections(computeJourneyLegs(makePair(-10)))[0];
    expect(negative.effectiveBufferMinutes).toBe(-10);
    expect(negative.riskLevel).toBe("missed");
    expect(negative.headline).toBe("-10 min");
  });

  it("applies delayMinutes even when AviationStack returns estimated equal to scheduled", () => {
    const computed = computeJourneyLegs([
      {
        ...BASE_LEGS[0],
        delayMinutes: 35,
        estimatedArrivalUtc: BASE_LEGS[0].scheduledArrivalUtc,
      },
      BASE_LEGS[1],
    ]);
    expect(computed[0].estimatedArrivalUtc).toBe("2026-12-13T16:45:00.000Z");
    const [conn] = assessConnections(computed);
    expect(conn.effectiveBufferMinutes).toBe(65);
    expect(conn.riskLevel).toBe("tight");
    expect(conn.headline).toBe("65 min");
  });

  it("detects airport-change transfers such as LHR to LGW", () => {
    const legs: FlightLeg[] = [
      { ...BASE_LEGS[0], originIata: "JFK", destinationIata: "LHR" },
      { ...BASE_LEGS[1], originIata: "LGW", destinationIata: "BCN" },
    ];
    const [conn] = assessConnections(computeJourneyLegs(legs));
    expect(conn.airportChange).toBe(true);
    expect(conn.toAirportIata).toBe("LGW");
    expect(conn.effectiveBufferMinutes).toBe(100);
    expect(conn.riskLevel).toBe("at_risk");
  });

  it("flags international transfer for international-to-international transit via JFK", () => {
    const legs: FlightLeg[] = [
      BASE_LEGS[0], // LHR -> JFK
      { ...BASE_LEGS[1], destinationIata: "YYZ" }, // JFK -> YYZ
    ];
    const [conn] = assessConnections(computeJourneyLegs(legs));
    expect(conn.isInternationalTransfer).toBe(true);
  });

  it("shifts connection from green to amber to red as live inbound delay grows", () => {
    const onTimeLegs = computeJourneyLegs(BASE_LEGS); // 100m
    expect(assessConnections(onTimeLegs)[0].riskLevel).toBe("safe");

    const amber70Legs = computeJourneyLegs([
      { ...BASE_LEGS[0], delayMinutes: 30 }, // 70m
      BASE_LEGS[1],
    ]);
    expect(assessConnections(amber70Legs)[0].riskLevel).toBe("tight");
    expect(assessConnections(amber70Legs)[0].headline).toBe("70 min");

    const tightLegs = computeJourneyLegs([
      { ...BASE_LEGS[0], delayMinutes: 55 }, // 45m
      BASE_LEGS[1],
    ]);
    expect(assessConnections(tightLegs)[0].riskLevel).toBe("tight");
    expect(assessConnections(tightLegs)[0].headline).toBe("45 min");

    const missedLegs = computeJourneyLegs([
      { ...BASE_LEGS[0], delayMinutes: 56 }, // 44m
      BASE_LEGS[1],
    ]);
    expect(assessConnections(missedLegs)[0].riskLevel).toBe("missed");
    expect(assessConnections(missedLegs)[0].headline).toBe("44 min");
  });

  it("detects terminal change when arrival and departure terminals differ", () => {
    const diffTerminal: FlightLeg[] = [
      BASE_LEGS[0],
      { ...BASE_LEGS[1], departureTerminal: "Terminal 4" },
    ];
    const [conn] = assessConnections(computeJourneyLegs(diffTerminal));
    expect(conn.terminalChange).toBe(true);
    expect(conn.effectiveBufferMinutes).toBe(100);
    expect(conn.riskLevel).toBe("safe");
  });

  it("flags cancelled legs regardless of buffer", () => {
    const cancelled: FlightLeg[] = [
      BASE_LEGS[0],
      { ...BASE_LEGS[1], status: "cancelled" },
    ];
    const [conn] = assessConnections(computeJourneyLegs(cancelled));
    expect(conn.riskLevel).toBe("cancelled");
    expect(conn.headline).toBe("Cancelled");
  });

  it("throws an explicit error on invalid timestamps", () => {
    const bad: FlightLeg[] = [
      { ...BASE_LEGS[0], scheduledDepartureUtc: "not-a-date" },
    ];
    expect(() => computeJourneyLegs(bad)).toThrow(/Invalid ISO timestamp/);
  });

  it("flags Schengen entry and exit accurately for MAN <-> PLQ routes", () => {
    const amsOutbound: FlightLeg[] = [
      {
        ...BASE_LEGS[0],
        originIata: "MAN",
        destinationIata: "AMS",
        scheduledDepartureUtc: "2026-12-24T06:00:00.000Z",
        scheduledArrivalUtc: "2026-12-24T07:20:00.000Z",
      },
      {
        ...BASE_LEGS[1],
        originIata: "AMS",
        destinationIata: "PLQ",
        scheduledDepartureUtc: "2026-12-24T09:10:00.000Z", // 110m layover
        scheduledArrivalUtc: "2026-12-24T11:20:00.000Z",
      },
    ];
    const [amsConn] = assessConnections(computeJourneyLegs(amsOutbound));
    expect(amsConn.schengenCrossing).toBe("entering");
    expect(amsConn.isInternationalTransfer).toBe(true);
    expect(amsConn.effectiveBufferMinutes).toBe(110);
    expect(amsConn.riskLevel).toBe("safe");
    expect(amsConn.headline).toBe("110 min");

    const cphInbound: FlightLeg[] = [
      {
        ...BASE_LEGS[0],
        originIata: "PLQ",
        destinationIata: "CPH",
        scheduledDepartureUtc: "2026-12-24T11:00:00.000Z",
        scheduledArrivalUtc: "2026-12-24T12:10:00.000Z",
      },
      {
        ...BASE_LEGS[1],
        originIata: "CPH",
        destinationIata: "MAN",
        scheduledDepartureUtc: "2026-12-24T14:15:00.000Z", // 125m layover
        scheduledArrivalUtc: "2026-12-24T16:15:00.000Z",
      },
    ];
    const [inConn] = assessConnections(computeJourneyLegs(cphInbound));
    expect(inConn.schengenCrossing).toBe("exiting");
    expect(inConn.effectiveBufferMinutes).toBe(125);
    expect(inConn.riskLevel).toBe("safe");
    expect(inConn.headline).toBe("125 min");
  });

  it("does not flag Schengen border crossing for intra-Schengen connections", () => {
    const legs: FlightLeg[] = [
      { ...BASE_LEGS[0], originIata: "FRA", destinationIata: "AMS" },
      { ...BASE_LEGS[1], originIata: "AMS", destinationIata: "PLQ" },
    ];
    const [conn] = assessConnections(computeJourneyLegs(legs));
    expect(conn.schengenCrossing).toBe("none");
    expect(conn.isInternationalTransfer).toBe(false);
  });

  it("picks highest severity across multiple connections", () => {
    const worst = getWorstConnectionRisk([
      {
        ...assessConnections(computeJourneyLegs(BASE_LEGS))[0],
        riskLevel: "safe",
        headline: "130 min",
      },
      {
        ...assessConnections(computeJourneyLegs(BASE_LEGS))[0],
        riskLevel: "missed",
        headline: "30 min",
      },
    ]);
    expect(worst?.riskLevel).toBe("missed");
    expect(worst?.headline).toBe("30 min");
  });
});
