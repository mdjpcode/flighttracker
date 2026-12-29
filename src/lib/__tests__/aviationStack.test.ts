import { describe, expect, it } from "vitest";
import {
  classifyAviationStackError,
  mapAviationStackStatus,
  mapAviationStackToLeg,
  normalizeBaggageBelt,
  normalizeFlightDate,
  normalizeFlightIata,
  parseAviationStackTimeToUtc,
  parseFlightQuery,
  selectBestFlightCandidate,
} from "../aviationStack";

describe("aviationStack helpers", () => {
  it("normalizes and validates IATA and ICAO flight numbers", () => {
    expect(normalizeFlightIata(" ba 117 ")).toBe("BA117");
    expect(normalizeFlightIata("AA-1")).toBe("AA1");
    expect(normalizeFlightIata("U21234")).toBe("U21234");
    expect(normalizeFlightIata("")).toBeNull();
    expect(normalizeFlightIata("INVALID FLIGHT!!!")).toBeNull();
  });

  it("validates real YYYY-MM-DD calendar dates and rejects invalid ones", () => {
    expect(normalizeFlightDate("2026-12-26")).toBe("2026-12-26");
    expect(normalizeFlightDate(" 2024-02-29 ")).toBe("2024-02-29");
    expect(normalizeFlightDate("2026-02-29")).toBeNull();
    expect(normalizeFlightDate("2026-02-31")).toBeNull();
    expect(normalizeFlightDate("26-12-2026")).toBeNull();
    expect(normalizeFlightDate("")).toBeNull();
  });

  it("distinguishes passenger IATA codes from 3-letter ICAO callsigns and trims leading zeros", () => {
    expect(parseFlightQuery("BA 0117")).toEqual({
      param: "flight_iata",
      value: "BA117",
      normalized: "BA117",
    });
    expect(parseFlightQuery("u2 801")).toEqual({
      param: "flight_iata",
      value: "U2801",
      normalized: "U2801",
    });
    expect(parseFlightQuery("EZY801")).toEqual({
      param: "flight_icao",
      value: "EZY801",
      normalized: "EZY801",
    });
    expect(parseFlightQuery("baw0117")).toEqual({
      param: "flight_icao",
      value: "BAW117",
      normalized: "BAW117",
    });
    expect(parseFlightQuery("??")).toBeNull();
  });

  it("converts AviationStack local wall-clock +00:00 timestamps to true UTC with DST", () => {
    // Winter (EST = UTC-5): 14:30 New York local -> 19:30Z
    expect(
      parseAviationStackTimeToUtc("2026-12-23T14:30:00+00:00", "America/New_York")
    ).toBe("2026-12-23T19:30:00.000Z");

    // Summer (EDT = UTC-4): 14:30 New York local -> 18:30Z
    expect(
      parseAviationStackTimeToUtc("2026-07-15T14:30:00+00:00", "America/New_York")
    ).toBe("2026-07-15T18:30:00.000Z");

    // London BST (UTC+1): 09:00 London local -> 08:00Z
    expect(
      parseAviationStackTimeToUtc("2026-07-15T09:00:00+00:00", "Europe/London")
    ).toBe("2026-07-15T08:00:00.000Z");

    // Real non-zero offset is preserved
    expect(
      parseAviationStackTimeToUtc("2026-12-23T14:30:00-05:00", "America/New_York")
    ).toBe("2026-12-23T19:30:00.000Z");

    expect(parseAviationStackTimeToUtc("", "UTC")).toBeNull();
    expect(parseAviationStackTimeToUtc("not-a-date", "America/New_York")).toBeNull();
  });

  it("maps AviationStack flight statuses accurately", () => {
    expect(mapAviationStackStatus("active")).toBe("in_flight");
    expect(mapAviationStackStatus("landed")).toBe("landed");
    expect(mapAviationStackStatus("cancelled")).toBe("cancelled");
    expect(mapAviationStackStatus("diverted")).toBe("diverted");
    expect(mapAviationStackStatus("incident")).toBe("incident");
    expect(mapAviationStackStatus("scheduled")).toBe("scheduled");
    expect(mapAviationStackStatus(null)).toBe("scheduled");
  });

  it("classifies AviationStack error codes into actionable HTTP statuses", () => {
    expect(
      classifyAviationStackError("invalid_access_key", "bad key", 401).status
    ).toBe(401);
    expect(
      classifyAviationStackError("https_access_restricted", "no https", 403).status
    ).toBe(403);
    expect(
      classifyAviationStackError("usage_limit_reached", "quota hit", 200).status
    ).toBe(429);
    expect(
      classifyAviationStackError(undefined, undefined, 503).status
    ).toBe(502);
  });

  it("selects the active flight with live telemetry over stale landed records", () => {
    const nowMs = new Date("2026-12-23T12:00:00.000Z").getTime();
    const landedYesterday = {
      flight_status: "landed",
      departure: { iata: "LHR", scheduled: "2026-12-22T08:30:00+00:00", timezone: "Europe/London" },
      arrival: { iata: "JFK", scheduled: "2026-12-22T11:30:00+00:00", timezone: "America/New_York" },
    };
    const activeNoLive = {
      flight_status: "active",
      departure: { iata: "LHR", scheduled: "2026-12-23T08:30:00+00:00", timezone: "Europe/London" },
      arrival: { iata: "JFK", scheduled: "2026-12-23T11:30:00+00:00", timezone: "America/New_York" },
    };
    const activeWithLive = {
      flight_status: "active",
      departure: { iata: "LHR", scheduled: "2026-12-23T08:30:00+00:00", timezone: "Europe/London" },
      arrival: { iata: "JFK", scheduled: "2026-12-23T11:30:00+00:00", timezone: "America/New_York" },
      live: { latitude: 52.1, longitude: -30.5 },
    };

    const chosen = selectBestFlightCandidate(
      [landedYesterday, activeNoLive, activeWithLive],
      nowMs
    );
    expect(chosen).toBe(activeWithLive);
  });

  it("filters strictly by targetDate so tomorrow's scheduled flight beats today's active flight", () => {
    const nowMs = new Date("2026-12-25T11:00:00.000Z").getTime();
    const activeToday = {
      flight_date: "2026-12-25",
      flight_status: "active",
      departure: { iata: "MAN", scheduled: "2026-12-25T10:30:00+00:00", timezone: "Europe/London" },
      arrival: { iata: "CPH", scheduled: "2026-12-25T13:20:00+00:00", timezone: "Europe/Copenhagen" },
    };
    const scheduledTomorrow = {
      flight_date: "2026-12-26",
      flight_status: "scheduled",
      departure: { iata: "MAN", scheduled: "2026-12-26T10:30:00+00:00", timezone: "Europe/London" },
      arrival: { iata: "CPH", scheduled: "2026-12-26T13:20:00+00:00", timezone: "Europe/Copenhagen" },
    };

    expect(
      selectBestFlightCandidate([activeToday, scheduledTomorrow], nowMs, "2026-12-26")
    ).toBe(scheduledTomorrow);
    expect(
      selectBestFlightCandidate([activeToday, scheduledTomorrow], nowMs, "2026-12-27")
    ).toBeNull();
  });

  it("maps a valid AviationStack payload with timezone conversion and live telemetry", () => {
    const leg = mapAviationStackToLeg(
      {
        flight_date: "2026-12-23",
        flight_status: "active",
        departure: {
          iata: "LHR",
          timezone: "Europe/London",
          terminal: "5",
          gate: "B38",
          delay: 15,
          scheduled: "2026-12-23T08:30:00+00:00",
        },
        arrival: {
          iata: "JFK",
          timezone: "America/New_York",
          terminal: "8",
          gate: "B14",
          delay: 20,
          scheduled: "2026-12-23T11:10:00+00:00", // 11:10 EST = 16:10Z
        },
        airline: { name: "British Airways", iata: "BA" },
        flight: { iata: "BA117", icao: "BAW117", number: "117" },
        aircraft: { iata: "A35K", registration: "G-XWBA" },
        live: {
          latitude: 52.1,
          longitude: -31.4,
          altitude: 11277.6,
          direction: -78,
          speed_horizontal: 900,
          speed_vertical: 0,
          is_ground: false,
        },
      },
      new Date("2026-12-23T12:20:00.000Z").getTime()
    );

    expect(leg).not.toBeNull();
    expect(leg?.scheduledDepartureUtc).toBe("2026-12-23T08:30:00.000Z");
    expect(leg?.scheduledArrivalUtc).toBe("2026-12-23T16:10:00.000Z");
    expect(leg?.delayMinutes).toBe(20);
    expect(leg?.livePosition?.headingDeg).toBe(282);
    expect(leg?.livePosition?.altitudeFt).toBe(37000);
  });

  it("rejects out-of-range live coordinates and falls back to estimated times when scheduled is null", () => {
    const leg = mapAviationStackToLeg({
      flight_status: "active",
      departure: { iata: "LHR", estimated: "2026-12-23T09:00:00+00:00" },
      arrival: { iata: "JFK", estimated: "2026-12-23T17:00:00+00:00" },
      live: { latitude: 999, longitude: -30 },
    });
    expect(leg).not.toBeNull();
    expect(leg?.livePosition).toBeUndefined();
    expect(leg?.scheduledDepartureUtc).toBe("2026-12-23T09:00:00.000Z");
  });

  it("normalizes baggage belts and maps arrival.baggage from AviationStack", () => {
    expect(normalizeBaggageBelt("4")).toBe("4");
    expect(normalizeBaggageBelt(" Belt 12 ")).toBe("12");
    expect(normalizeBaggageBelt("Carousel A10")).toBe("A10");
    expect(normalizeBaggageBelt("TBD")).toBeUndefined();
    expect(normalizeBaggageBelt(" - ")).toBeUndefined();
    expect(normalizeBaggageBelt(null)).toBeUndefined();
    expect(normalizeBaggageBelt("bad$$$value")).toBeUndefined();

    const leg = mapAviationStackToLeg({
      flight_status: "landed",
      departure: { iata: "AMS", scheduled: "2026-12-24T09:20:00+00:00", timezone: "Europe/Amsterdam" },
      arrival: {
        iata: "PLQ",
        scheduled: "2026-12-24T12:45:00+00:00",
        timezone: "Europe/Vilnius",
        baggage: "Belt 2",
      },
    });
    expect(leg?.arrivalBaggage).toBe("2");
  });

  it("returns null when required airport codes or schedule times are missing", () => {
    expect(mapAviationStackToLeg({ departure: { iata: "LHR" } })).toBeNull();
    expect(
      mapAviationStackToLeg({
        departure: { iata: "LHR" },
        arrival: { iata: "JFK" },
      })
    ).toBeNull();
    expect(mapAviationStackToLeg({})).toBeNull();
  });
});
