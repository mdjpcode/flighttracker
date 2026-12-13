import { describe, expect, it } from "vitest";
import {
  mapAviationStackStatus,
  mapAviationStackToLeg,
  normalizeFlightIata,
} from "../aviationStack";

describe("aviationStack helpers", () => {
  it("normalizes and validates IATA flight numbers", () => {
    expect(normalizeFlightIata(" ba 117 ")).toBe("BA117");
    expect(normalizeFlightIata("AA1")).toBe("AA1");
    expect(normalizeFlightIata("U21234")).toBe("U21234");
    expect(normalizeFlightIata("")).toBeNull();
    expect(normalizeFlightIata("INVALID FLIGHT!!!")).toBeNull();
  });

  it("maps AviationStack flight statuses accurately", () => {
    expect(mapAviationStackStatus("active")).toBe("in_flight");
    expect(mapAviationStackStatus("landed")).toBe("landed");
    expect(mapAviationStackStatus("cancelled")).toBe("cancelled");
    expect(mapAviationStackStatus("diverted")).toBe("delayed");
    expect(mapAviationStackStatus("scheduled")).toBe("scheduled");
    expect(mapAviationStackStatus(null)).toBe("scheduled");
  });

  it("maps a valid AviationStack payload to a FlightLeg", () => {
    const leg = mapAviationStackToLeg(
      {
        flight_status: "active",
        departure: {
          iata: "LHR",
          terminal: "5",
          gate: "B38",
          delay: 15,
          scheduled: "2026-12-13T08:30:00+00:00",
        },
        arrival: {
          iata: "JFK",
          terminal: "8",
          gate: "B14",
          delay: 20,
          scheduled: "2026-12-13T16:10:00+00:00",
        },
        airline: { name: "British Airways", iata: "BA" },
        flight: { iata: "BA117", icao: "BAW117", number: "117" },
        aircraft: { iata: "A35K", registration: "G-XWBA" },
        live: { altitude: 11277.6, speed_horizontal: 900, is_ground: false },
      },
      new Date("2026-12-13T12:20:00.000Z").getTime()
    );

    expect(leg).not.toBeNull();
    expect(leg?.flightNumber).toBe("BA117");
    expect(leg?.originIata).toBe("LHR");
    expect(leg?.destinationIata).toBe("JFK");
    expect(leg?.departureTerminal).toBe("Terminal 5");
    expect(leg?.arrivalGate).toBe("B14");
    expect(leg?.delayMinutes).toBe(20);
    expect(leg?.status).toBe("in_flight");
    expect(leg?.cruiseAltitudeFt).toBe(37000);
    expect(leg?.baseProgress).toBeCloseTo(0.5, 1);
  });

  it("returns null when origin or destination IATA is missing", () => {
    expect(mapAviationStackToLeg({ departure: { iata: "LHR" } })).toBeNull();
    expect(mapAviationStackToLeg({})).toBeNull();
  });
});
