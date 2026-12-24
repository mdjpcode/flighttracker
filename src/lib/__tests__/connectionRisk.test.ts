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

  it("classifies a comfortable international-to-domestic connection as safe", () => {
    const computed = computeJourneyLegs(BASE_LEGS);
    const [conn] = assessConnections(computed);

    // JFK base MCT 45 + 30 international customs = 75m; 100m buffer => +25m over MCT => safe
    expect(conn.isInternationalTransfer).toBe(true);
    expect(conn.terminalChange).toBe(false);
    expect(conn.airportChange).toBe(false);
    expect(conn.minimumConnectionMinutes).toBe(75);
    expect(conn.effectiveBufferMinutes).toBe(100);
    expect(conn.riskLevel).toBe("safe");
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
  });

  it("detects airport-change self-transfers such as LHR to LGW", () => {
    const legs: FlightLeg[] = [
      { ...BASE_LEGS[0], originIata: "JFK", destinationIata: "LHR" },
      { ...BASE_LEGS[1], originIata: "LGW", destinationIata: "BCN" },
    ];
    const [conn] = assessConnections(computeJourneyLegs(legs));
    expect(conn.airportChange).toBe(true);
    expect(conn.toAirportIata).toBe("LGW");
    // LHR base 60 + airport change 90 + intl 15 = 165m (or 150m if intl false)
    expect(conn.minimumConnectionMinutes).toBeGreaterThanOrEqual(150);
    expect(conn.riskLevel).toBe("at_risk");
  });

  it("requires US customs buffer even for international-to-international transit via JFK", () => {
    const legs: FlightLeg[] = [
      BASE_LEGS[0], // LHR -> JFK
      { ...BASE_LEGS[1], destinationIata: "YYZ" }, // JFK -> YYZ
    ];
    const [conn] = assessConnections(computeJourneyLegs(legs));
    expect(conn.isInternationalTransfer).toBe(true);
  });

  it("shifts connection from safe -> tight -> at_risk -> missed as live inbound delay grows", () => {
    const tightLegs = computeJourneyLegs([
      { ...BASE_LEGS[0], delayMinutes: 20 },
      BASE_LEGS[1],
    ]);
    expect(assessConnections(tightLegs)[0].riskLevel).toBe("tight");

    const atRiskLegs = computeJourneyLegs([
      { ...BASE_LEGS[0], delayMinutes: 45 },
      BASE_LEGS[1],
    ]);
    expect(assessConnections(atRiskLegs)[0].riskLevel).toBe("at_risk");

    const missedLegs = computeJourneyLegs([
      { ...BASE_LEGS[0], delayMinutes: 90 },
      BASE_LEGS[1],
    ]);
    expect(assessConnections(missedLegs)[0].riskLevel).toBe("missed");
  });

  it("adds terminal-change penalty when arrival and departure terminals differ", () => {
    const diffTerminal: FlightLeg[] = [
      BASE_LEGS[0],
      { ...BASE_LEGS[1], departureTerminal: "Terminal 4" },
    ];
    const [conn] = assessConnections(computeJourneyLegs(diffTerminal));
    expect(conn.terminalChange).toBe(true);
    expect(conn.minimumConnectionMinutes).toBe(100);
    expect(conn.riskLevel).toBe("tight");
  });

  it("flags cancelled legs regardless of buffer", () => {
    const cancelled: FlightLeg[] = [
      BASE_LEGS[0],
      { ...BASE_LEGS[1], status: "cancelled" },
    ];
    const [conn] = assessConnections(computeJourneyLegs(cancelled));
    expect(conn.riskLevel).toBe("cancelled");
  });

  it("throws an explicit error on invalid timestamps", () => {
    const bad: FlightLeg[] = [
      { ...BASE_LEGS[0], scheduledDepartureUtc: "not-a-date" },
    ];
    expect(() => computeJourneyLegs(bad)).toThrow(/Invalid ISO timestamp/);
  });

  it("flags Schengen entry passport control for MAN -> AMS -> PLQ", () => {
    const legs: FlightLeg[] = [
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
    const [conn] = assessConnections(computeJourneyLegs(legs));
    expect(conn.schengenCrossing).toBe("entering");
    expect(conn.isInternationalTransfer).toBe(true);
    expect(conn.securityRecheckRequired).toBe(false);
    // AMS base 60 + border 30 = 90m; 110m => +20m margin => safe
    expect(conn.minimumConnectionMinutes).toBe(90);
    expect(conn.riskLevel).toBe("safe");
  });

  it("adds transfer security buffer for outbound MAN -> CPH -> PLQ, but not return PLQ -> CPH -> MAN", () => {
    const outbound: FlightLeg[] = [
      {
        ...BASE_LEGS[0],
        originIata: "MAN",
        destinationIata: "CPH",
        scheduledDepartureUtc: "2026-12-24T06:00:00.000Z",
        scheduledArrivalUtc: "2026-12-24T07:55:00.000Z",
      },
      {
        ...BASE_LEGS[1],
        originIata: "CPH",
        destinationIata: "PLQ",
        scheduledDepartureUtc: "2026-12-24T09:20:00.000Z", // 85m layover
        scheduledArrivalUtc: "2026-12-24T10:30:00.000Z",
      },
    ];
    const [outConn] = assessConnections(computeJourneyLegs(outbound));
    expect(outConn.schengenCrossing).toBe("entering");
    expect(outConn.securityRecheckRequired).toBe(true);
    expect(outConn.securityExtraMinutes).toBe(15);
    expect(outConn.minimumConnectionMinutes).toBe(95); // 50 + 30 + 15
    expect(outConn.riskLevel).toBe("tight");

    const inbound: FlightLeg[] = [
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
        scheduledDepartureUtc: "2026-12-24T13:35:00.000Z", // 85m layover
        scheduledArrivalUtc: "2026-12-24T15:35:00.000Z",
      },
    ];
    const [inConn] = assessConnections(computeJourneyLegs(inbound));
    expect(inConn.schengenCrossing).toBe("exiting");
    expect(inConn.securityRecheckRequired).toBe(false);
    expect(inConn.securityExtraMinutes).toBe(0);
    expect(inConn.minimumConnectionMinutes).toBe(80); // 50 + 30
  });

  it("raises buffer and gate-close cutoff for separate tickets at AMS", () => {
    const legs: FlightLeg[] = [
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
    const [conn] = assessConnections(computeJourneyLegs(legs), {
      separateTickets: true,
    });
    expect(conn.separateTickets).toBe(true);
    expect(conn.securityRecheckRequired).toBe(true);
    expect(conn.separateTicketExtraMinutes).toBe(90);
    expect(conn.minimumConnectionMinutes).toBe(180); // 60 + 30 + 90
    expect(conn.riskLevel).toBe("at_risk");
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
});
