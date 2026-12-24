import { describe, expect, it } from "vitest";
import { formatClock, getHeaderClocks } from "../clocks";
import { assessConnections, computeJourneyLegs } from "../connectionRisk";
import type { FlightLeg } from "../types";

const BASE_LEG: FlightLeg = {
  id: "leg-1",
  flightNumber: "KL 1030",
  callsign: "KLM1030",
  airline: "KLM",
  aircraft: "Embraer E190",
  registration: "PH-EZL",
  originIata: "MAN",
  destinationIata: "AMS",
  scheduledDepartureUtc: "2026-12-24T06:00:00.000Z",
  scheduledArrivalUtc: "2026-12-24T07:20:00.000Z",
  departureTerminal: "Terminal 2",
  departureGate: "A8",
  arrivalTerminal: "Terminal 1",
  arrivalGate: "B14",
  status: "scheduled",
  delayMinutes: 0,
  cruiseAltitudeFt: 35000,
  cruiseSpeedKts: 430,
};

describe("clocks helper", () => {
  it("formats DST-safe 24-hour times and falls back to UTC on invalid timezones", () => {
    const winter = new Date("2026-12-24T10:33:00.000Z");
    expect(formatClock(winter, "Europe/London")).toBe("10:33");
    expect(formatClock(winter, "Europe/Amsterdam")).toBe("11:33");
    expect(formatClock(winter, "Europe/Vilnius")).toBe("12:33");
    expect(formatClock(winter, "Invalid/Zone")).toBe("10:33");

    const summer = new Date("2026-07-15T10:33:00.000Z");
    expect(formatClock(summer, "Europe/London")).toBe("11:33");
    expect(formatClock(summer, "Europe/Copenhagen")).toBe("12:33");
    expect(formatClock(summer, "Europe/Vilnius")).toBe("13:33");
  });

  it("returns only UK and LT when there are no connections", () => {
    expect(getHeaderClocks([], []).map((c) => c.label)).toEqual(["UK", "LT"]);

    const single = computeJourneyLegs([BASE_LEG]);
    expect(
      getHeaderClocks(single, assessConnections(single)).map((c) => c.label)
    ).toEqual(["UK", "LT"]);
  });

  it("inserts the transfer airport clock between UK and LT for AMS and CPH routes", () => {
    const amsLegs = computeJourneyLegs([
      BASE_LEG,
      {
        ...BASE_LEG,
        id: "leg-2",
        originIata: "AMS",
        destinationIata: "PLQ",
        scheduledDepartureUtc: "2026-12-24T09:10:00.000Z",
        scheduledArrivalUtc: "2026-12-24T11:20:00.000Z",
      },
    ]);
    const amsClocks = getHeaderClocks(amsLegs, assessConnections(amsLegs));
    expect(amsClocks).toEqual([
      {
        label: "UK",
        timeZone: "Europe/London",
        title: "United Kingdom (Europe/London)",
      },
      {
        label: "AMS",
        timeZone: "Europe/Amsterdam",
        title: "Amsterdam (Europe/Amsterdam)",
      },
      {
        label: "LT",
        timeZone: "Europe/Vilnius",
        title: "Lithuania (Europe/Vilnius)",
      },
    ]);

    const cphLegs = computeJourneyLegs([
      {
        ...BASE_LEG,
        originIata: "PLQ",
        destinationIata: "CPH",
      },
      {
        ...BASE_LEG,
        id: "leg-2",
        originIata: "CPH",
        destinationIata: "MAN",
        scheduledDepartureUtc: "2026-12-24T09:10:00.000Z",
        scheduledArrivalUtc: "2026-12-24T11:20:00.000Z",
      },
    ]);
    expect(
      getHeaderClocks(cphLegs, assessConnections(cphLegs)).map((c) => c.label)
    ).toEqual(["UK", "CPH", "LT"]);
  });

  it("falls back to leg timezone metadata for airports not in the curated catalog", () => {
    const legs = computeJourneyLegs([
      {
        ...BASE_LEG,
        destinationIata: "RIX",
        destinationTimezone: "Europe/Riga",
      },
      {
        ...BASE_LEG,
        id: "leg-2",
        originIata: "RIX",
        destinationIata: "PLQ",
        scheduledDepartureUtc: "2026-12-24T09:10:00.000Z",
        scheduledArrivalUtc: "2026-12-24T10:00:00.000Z",
      },
    ]);
    const clocks = getHeaderClocks(legs, assessConnections(legs));
    expect(clocks.map((c) => ({ label: c.label, timeZone: c.timeZone }))).toEqual([
      { label: "UK", timeZone: "Europe/London" },
      { label: "RIX", timeZone: "Europe/Riga" },
      { label: "LT", timeZone: "Europe/Vilnius" },
    ]);
  });

  it("uses outbound originTimezone when inbound lacks timezone metadata and skips unresolvable hubs", () => {
    const outboundFallback = computeJourneyLegs([
      { ...BASE_LEG, destinationIata: "ZZZ" },
      {
        ...BASE_LEG,
        id: "leg-2",
        originIata: "ZZZ",
        originTimezone: "Europe/Warsaw",
        destinationIata: "PLQ",
        scheduledDepartureUtc: "2026-12-24T09:10:00.000Z",
        scheduledArrivalUtc: "2026-12-24T10:30:00.000Z",
      },
    ]);
    expect(
      getHeaderClocks(outboundFallback, assessConnections(outboundFallback)).map(
        (c) => ({ label: c.label, timeZone: c.timeZone })
      )
    ).toEqual([
      { label: "UK", timeZone: "Europe/London" },
      { label: "ZZZ", timeZone: "Europe/Warsaw" },
      { label: "LT", timeZone: "Europe/Vilnius" },
    ]);

    const unknown = computeJourneyLegs([
      { ...BASE_LEG, destinationIata: "ZZZ" },
      {
        ...BASE_LEG,
        id: "leg-2",
        originIata: "ZZZ",
        destinationIata: "PLQ",
        scheduledDepartureUtc: "2026-12-24T09:10:00.000Z",
        scheduledArrivalUtc: "2026-12-24T10:30:00.000Z",
      },
    ]);
    expect(
      getHeaderClocks(unknown, assessConnections(unknown)).map((c) => c.label)
    ).toEqual(["UK", "LT"]);
  });

  it("deduplicates repeated transfer hubs and avoids duplicate airport-change clocks in the same timezone", () => {
    const multiStop = computeJourneyLegs([
      BASE_LEG,
      {
        ...BASE_LEG,
        id: "leg-2",
        originIata: "AMS",
        destinationIata: "CPH",
        scheduledDepartureUtc: "2026-12-24T09:10:00.000Z",
        scheduledArrivalUtc: "2026-12-24T10:30:00.000Z",
      },
      {
        ...BASE_LEG,
        id: "leg-3",
        originIata: "CPH",
        destinationIata: "AMS",
        scheduledDepartureUtc: "2026-12-24T12:00:00.000Z",
        scheduledArrivalUtc: "2026-12-24T13:20:00.000Z",
      },
      {
        ...BASE_LEG,
        id: "leg-4",
        originIata: "AMS",
        destinationIata: "PLQ",
        scheduledDepartureUtc: "2026-12-24T15:00:00.000Z",
        scheduledArrivalUtc: "2026-12-24T17:10:00.000Z",
      },
    ]);
    expect(
      getHeaderClocks(multiStop, assessConnections(multiStop)).map((c) => c.label)
    ).toEqual(["UK", "AMS", "CPH", "LT"]);

    const sameTzChange = computeJourneyLegs([
      { ...BASE_LEG, originIata: "JFK", destinationIata: "LHR" },
      {
        ...BASE_LEG,
        id: "leg-2",
        originIata: "LGW",
        destinationIata: "PLQ",
        scheduledDepartureUtc: "2026-12-24T11:00:00.000Z",
        scheduledArrivalUtc: "2026-12-24T14:00:00.000Z",
      },
    ]);
    expect(
      getHeaderClocks(sameTzChange, assessConnections(sameTzChange)).map(
        (c) => c.label
      )
    ).toEqual(["UK", "LHR", "LT"]);

    const diffTzChange = computeJourneyLegs([
      { ...BASE_LEG, originIata: "MAN", destinationIata: "LHR" },
      {
        ...BASE_LEG,
        id: "leg-2",
        originIata: "AMS",
        destinationIata: "PLQ",
        scheduledDepartureUtc: "2026-12-24T11:00:00.000Z",
        scheduledArrivalUtc: "2026-12-24T13:00:00.000Z",
      },
    ]);
    expect(
      getHeaderClocks(diffTzChange, assessConnections(diffTzChange)).map(
        (c) => c.label
      )
    ).toEqual(["UK", "LHR", "AMS", "LT"]);
  });
});
