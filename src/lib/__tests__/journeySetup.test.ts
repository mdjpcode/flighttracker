import { describe, expect, it } from "vitest";
import { buildManualFlightLeg, createEmptyLegDraft } from "../journeySetup";

describe("buildManualFlightLeg", () => {
  it("converts airport-local summer times to true UTC across BST and CEST", () => {
    const result = buildManualFlightLeg(
      {
        ...createEmptyLegDraft("MAN", "AMS", "1", "kl 1072"),
        departureDate: "2026-07-15",
        departureTime: "07:00", // BST (UTC+1) -> 06:00Z
        arrivalDate: "2026-07-15",
        arrivalTime: "09:20", // CEST (UTC+2) -> 07:20Z
        departureTerminal: "Terminal 2",
        departureGate: "a12",
      },
      "Flight 1"
    );

    expect(result.error).toBeUndefined();
    expect(result.leg?.flightNumber).toBe("KL1072");
    expect(result.leg?.scheduledDepartureUtc).toBe("2026-07-15T06:00:00.000Z");
    expect(result.leg?.scheduledArrivalUtc).toBe("2026-07-15T07:20:00.000Z");
    expect(result.leg?.departureTerminal).toBe("Terminal 2");
    expect(result.leg?.departureGate).toBe("A12");
    expect(result.leg?.arrivalTerminal).toBe("Terminal TBD");
    expect(result.leg?.originTimezone).toBe("Europe/London");
    expect(result.leg?.destinationTimezone).toBe("Europe/Amsterdam");
  });

  it("supports winter GMT/EET conversion for CPH -> PLQ and optional arrival date mirroring", () => {
    const result = buildManualFlightLeg(
      {
        ...createEmptyLegDraft("CPH", "PLQ", "2", "SK1734"),
        departureDate: "2026-12-24",
        departureTime: "10:00", // CET (UTC+1) -> 09:00Z
        arrivalDate: "", // mirrors departure date
        arrivalTime: "12:10", // EET (UTC+2) -> 10:10Z
      },
      "Flight 2"
    );

    expect(result.error).toBeUndefined();
    expect(result.leg?.scheduledDepartureUtc).toBe("2026-12-24T09:00:00.000Z");
    expect(result.leg?.scheduledArrivalUtc).toBe("2026-12-24T10:10:00.000Z");
  });

  it("rejects arrival earlier than departure, missing fields, and matching airports", () => {
    const badTime = buildManualFlightLeg(
      {
        ...createEmptyLegDraft("MAN", "AMS", "1", "KL1072"),
        departureDate: "2026-12-24",
        departureTime: "10:00",
        arrivalDate: "2026-12-24",
        arrivalTime: "09:30",
      },
      "Flight 1"
    );
    expect(badTime.error).toMatch(/after departure/i);

    const sameAirport = buildManualFlightLeg(
      {
        ...createEmptyLegDraft("AMS", "AMS", "1", "KL1072"),
        departureDate: "2026-12-24",
        departureTime: "10:00",
        arrivalDate: "2026-12-24",
        arrivalTime: "12:00",
      },
      "Flight 1"
    );
    expect(sameAirport.error).toMatch(/different/i);

    const badFlight = buildManualFlightLeg(
      {
        ...createEmptyLegDraft("MAN", "AMS", "1", "!!!"),
        departureDate: "2026-12-24",
        departureTime: "10:00",
        arrivalDate: "2026-12-24",
        arrivalTime: "12:00",
      },
      "Flight 1"
    );
    expect(badFlight.error).toMatch(/valid flight number/i);
  });
});
