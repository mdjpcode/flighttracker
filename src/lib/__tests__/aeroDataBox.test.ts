import { describe, expect, it } from "vitest";
import {
  AERODATABOX_BASE_URL,
  buildAeroDataBoxFlightUrl,
  classifyAeroDataBoxError,
  collectAeroDataBoxAvailableDates,
  extractAeroDataBoxFlightDate,
  mapAeroDataBoxStatus,
  mapAeroDataBoxToLeg,
  parseAeroDataBoxDateTimeToUtc,
  parseAeroDataBoxIsoString,
  parseRetryAfterMs,
  selectBestAeroDataBoxCandidate,
  type AeroDataBoxFlightItem,
} from "../aeroDataBox";
import { computeJourneyLegs } from "../connectionRisk";

describe("aeroDataBox helpers", () => {
  it("builds RapidAPI Flight Status URLs for IATA Number and ICAO CallSign with and without date", () => {
    expect(buildAeroDataBoxFlightUrl("flight_iata", "KL1072")).toBe(
      `${AERODATABOX_BASE_URL}/flights/Number/KL1072?withAircraftImage=false&withLocation=true&withFlightPlan=false`
    );
    expect(buildAeroDataBoxFlightUrl("flight_icao", "KLM1072", "2026-12-26")).toBe(
      `${AERODATABOX_BASE_URL}/flights/CallSign/KLM1072/2026-12-26?withAircraftImage=false&withLocation=true&withFlightPlan=false&dateLocalRole=Departure`
    );
  });

  it("parses space-separated UTC and local timestamps reliably", () => {
    expect(parseAeroDataBoxIsoString("2026-12-26 10:30Z")).toBe("2026-12-26T10:30:00.000Z");
    expect(parseAeroDataBoxIsoString("2026-12-26T10:30:00Z")).toBe("2026-12-26T10:30:00.000Z");
    expect(parseAeroDataBoxIsoString("")).toBeNull();
    expect(parseAeroDataBoxIsoString("not-a-date")).toBeNull();

    expect(
      parseAeroDataBoxDateTimeToUtc({
        utc: "2026-12-26 10:30Z",
        local: "2026-12-26 11:30+01:00",
      })
    ).toBe("2026-12-26T10:30:00.000Z");
    expect(
      parseAeroDataBoxDateTimeToUtc({
        local: "2026-12-26 11:30+01:00",
      })
    ).toBe("2026-12-26T10:30:00.000Z");
    expect(
      parseAeroDataBoxDateTimeToUtc(
        { local: "2026-07-11 12:00" },
        "Europe/Vilnius"
      )
    ).toBe("2026-07-11T09:00:00.000Z");
  });

  it("maps all AeroDataBox FlightStatus enum values", () => {
    expect(mapAeroDataBoxStatus("EnRoute")).toBe("in_flight");
    expect(mapAeroDataBoxStatus("Departed")).toBe("in_flight");
    expect(mapAeroDataBoxStatus("Approaching")).toBe("in_flight");
    expect(mapAeroDataBoxStatus("Arrived")).toBe("landed");
    expect(mapAeroDataBoxStatus("Boarding")).toBe("boarding");
    expect(mapAeroDataBoxStatus("GateClosed")).toBe("boarding");
    expect(mapAeroDataBoxStatus("Delayed")).toBe("delayed");
    expect(mapAeroDataBoxStatus("Canceled")).toBe("cancelled");
    expect(mapAeroDataBoxStatus("CanceledUncertain")).toBe("cancelled");
    expect(mapAeroDataBoxStatus("Diverted")).toBe("diverted");
    expect(mapAeroDataBoxStatus("Expected")).toBe("scheduled");
    expect(mapAeroDataBoxStatus("CheckIn")).toBe("scheduled");
    expect(mapAeroDataBoxStatus("Unknown")).toBe("scheduled");
  });

  it("maps a complete AeroDataBox flight item including aircraft reg/modeS, baggage belt, and live location", () => {
    const nowMs = Date.parse("2026-12-26T11:15:00Z");
    const item: AeroDataBoxFlightItem = {
      number: "KL 1072",
      callSign: "KLM1072",
      status: "EnRoute",
      codeshareStatus: "IsOperator",
      airline: { name: "KLM", iata: "KL", icao: "KLM" },
      aircraft: { reg: "ph-bxo", modeS: "484161", model: "Boeing 737-800" },
      departure: {
        airport: { iata: "MAN", icao: "EGCC", timeZone: "Europe/London" },
        scheduledTime: { utc: "2026-12-26 10:30Z", local: "2026-12-26 10:30+00:00" },
        revisedTime: { utc: "2026-12-26 10:45Z", local: "2026-12-26 10:45+00:00" },
        terminal: "2",
        gate: "A12",
      },
      arrival: {
        airport: { iata: "AMS", icao: "EHAM", timeZone: "Europe/Amsterdam" },
        scheduledTime: { utc: "2026-12-26 12:00Z", local: "2026-12-26 13:00+01:00" },
        revisedTime: { utc: "2026-12-26 12:10Z", local: "2026-12-26 13:10+01:00" },
        terminal: "Terminal 1",
        gate: "D42",
        baggageBelt: "Belt 6",
      },
      location: {
        lat: 52.8,
        lon: 2.1,
        altitude: { feet: 35000.4, meter: 10668 },
        groundSpeed: { kt: 445.6, kmPerHour: 825 },
        trueTrack: { deg: 108.4 },
        vsiFpm: -128,
        reportedAtUtc: "2026-12-26 11:14:30Z",
      },
    };

    const leg = mapAeroDataBoxToLeg(item, nowMs);
    expect(leg).not.toBeNull();
    expect(leg?.flightNumber).toBe("KL1072");
    expect(leg?.callsign).toBe("KLM1072");
    expect(leg?.airline).toBe("KLM");
    expect(leg?.aircraft).toBe("Boeing 737-800");
    expect(leg?.registration).toBe("PH-BXO");
    expect(leg?.icao24).toBe("484161");
    expect(leg?.originIata).toBe("MAN");
    expect(leg?.destinationIata).toBe("AMS");
    expect(leg?.flightDate).toBe("2026-12-26");
    expect(leg?.departureTerminal).toBe("Terminal 2");
    expect(leg?.departureGate).toBe("A12");
    expect(leg?.arrivalTerminal).toBe("Terminal 1");
    expect(leg?.arrivalGate).toBe("D42");
    expect(leg?.arrivalBaggage).toBe("6");
    expect(leg?.status).toBe("in_flight");
    expect(leg?.departureDelayMinutes).toBe(15);
    expect(leg?.arrivalDelayMinutes).toBe(10);
    expect(leg?.delayMinutes).toBe(15);
    expect(leg?.dataSource).toBe("aerodatabox");
    expect(leg?.livePosition).toEqual({
      lat: 52.8,
      lon: 2.1,
      altitudeFt: 35000,
      groundSpeedKts: 446,
      headingDeg: 108,
      verticalRateFpm: -128,
      updatedAtUtc: "2026-12-26T11:14:30.000Z",
      source: "aerodatabox",
      icao24: "484161",
    });
  });

  it("preserves confirmed on-time landing after a delayed departure", () => {
    const leg = mapAeroDataBoxToLeg({
      number: "SK 540",
      status: "Arrived",
      departure: {
        airport: { iata: "MAN" },
        scheduledTime: { utc: "2026-12-26 08:00Z", local: "2026-12-26 08:00+00:00" },
        revisedTime: { utc: "2026-12-26 08:20Z", local: "2026-12-26 08:20+00:00" },
      },
      arrival: {
        airport: { iata: "CPH" },
        scheduledTime: { utc: "2026-12-26 10:00Z", local: "2026-12-26 11:00+01:00" },
        revisedTime: { utc: "2026-12-26 10:00Z", local: "2026-12-26 11:00+01:00" },
      },
    })!;

    const [computed] = computeJourneyLegs([leg]);
    expect(computed.effectiveDelayMinutes).toBe(0);
    expect(computed.estimatedArrivalUtc).toBe("2026-12-26T10:00:00.000Z");
  });

  it("propagates departure delay to arrival when no arrival estimate is published yet", () => {
    const leg = mapAeroDataBoxToLeg({
      number: "SK 540",
      status: "Delayed",
      departure: {
        airport: { iata: "MAN" },
        scheduledTime: { utc: "2026-12-26 08:00Z", local: "2026-12-26 08:00+00:00" },
        revisedTime: { utc: "2026-12-26 08:25Z", local: "2026-12-26 08:25+00:00" },
      },
      arrival: {
        airport: { iata: "CPH" },
        scheduledTime: { utc: "2026-12-26 10:00Z", local: "2026-12-26 11:00+01:00" },
      },
    })!;

    expect(leg.departureDelayMinutes).toBe(25);
    expect(leg.arrivalDelayMinutes).toBe(25);
    const [computed] = computeJourneyLegs([leg]);
    expect(computed.estimatedArrivalUtc).toBe("2026-12-26T10:25:00.000Z");
  });

  it("selects matching targetDate and prefers operator/active flights over codeshares", () => {
    const items: AeroDataBoxFlightItem[] = [
      {
        number: "SK 540",
        status: "EnRoute",
        codeshareStatus: "IsOperator",
        departure: {
          airport: { iata: "MAN" },
          scheduledTime: { utc: "2026-12-25 10:30Z", local: "2026-12-25 10:30+00:00" },
        },
        arrival: {
          airport: { iata: "CPH" },
          scheduledTime: { utc: "2026-12-25 12:20Z", local: "2026-12-25 13:20+01:00" },
        },
      },
      {
        number: "SK 540",
        status: "Expected",
        codeshareStatus: "IsCodeshared",
        departure: {
          airport: { iata: "MAN" },
          scheduledTime: { utc: "2026-12-26 10:30Z", local: "2026-12-26 10:30+00:00" },
        },
        arrival: {
          airport: { iata: "CPH" },
          scheduledTime: { utc: "2026-12-26 12:20Z", local: "2026-12-26 13:20+01:00" },
        },
      },
      {
        number: "SK 540",
        status: "Expected",
        codeshareStatus: "IsOperator",
        departure: {
          airport: { iata: "MAN" },
          scheduledTime: { utc: "2026-12-26 10:30Z", local: "2026-12-26 10:30+00:00" },
        },
        arrival: {
          airport: { iata: "CPH" },
          scheduledTime: { utc: "2026-12-26 12:20Z", local: "2026-12-26 13:20+01:00" },
        },
      },
    ];

    expect(collectAeroDataBoxAvailableDates(items)).toEqual(["2026-12-25", "2026-12-26"]);

    const chosen = selectBestAeroDataBoxCandidate(
      items,
      Date.parse("2026-12-25T11:00:00Z"),
      "2026-12-26"
    );
    expect(chosen).not.toBeNull();
    expect(extractAeroDataBoxFlightDate(chosen!)).toBe("2026-12-26");
    expect(chosen?.codeshareStatus).toBe("IsOperator");

    expect(
      selectBestAeroDataBoxCandidate(items, Date.parse("2026-12-25T11:00:00Z"), "2026-12-29")
    ).toBeNull();
  });

  it("classifies RapidAPI auth, quota, rate-limit, legal, and server errors accurately", () => {
    expect(
      classifyAeroDataBoxError("You are not subscribed to this API.", 403)
    ).toEqual({
      status: 403,
      message: expect.stringMatching(/not subscribed to AeroDataBox/i),
    });

    expect(
      classifyAeroDataBoxError(
        "You have exceeded the MONTHLY quota for Requests on your current plan, BASIC.",
        429,
        "0"
      )
    ).toEqual({
      status: 429,
      monthlyLimit: true,
      message: expect.stringMatching(/monthly RapidAPI quota/i),
    });

    expect(
      classifyAeroDataBoxError("Too many requests per second", 429, "180")
    ).toEqual({
      status: 429,
      monthlyLimit: false,
      message: "Too many requests per second",
    });

    expect(classifyAeroDataBoxError(undefined, 451).status).toBe(451);
    expect(classifyAeroDataBoxError(undefined, 503).status).toBe(502);
  });

  it("parses Retry-After delta-seconds and HTTP-date headers", () => {
    const now = Date.UTC(2026, 11, 26, 12, 0, 0);
    expect(parseRetryAfterMs("90", now)).toBe(90_000);
    expect(parseRetryAfterMs("Sat, 26 Dec 2026 12:02:00 GMT", now)).toBe(120_000);
    expect(parseRetryAfterMs("0", now)).toBeNull();
    expect(parseRetryAfterMs(null, now)).toBeNull();
  });
});
