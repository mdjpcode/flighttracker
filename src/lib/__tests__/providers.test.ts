import { describe, expect, it } from "vitest";
import { classifyAirLabsError, mapAirLabsStatus, mapAirLabsToLeg } from "../airLabs";
import { parseAdsbLolAircraft } from "../adsbLol";
import { sanitizeErrorMessage } from "../http";

describe("airLabs adapter", () => {
  it("maps statuses accurately", () => {
    expect(mapAirLabsStatus("en-route")).toBe("in_flight");
    expect(mapAirLabsStatus("landed")).toBe("landed");
    expect(mapAirLabsStatus("cancelled")).toBe("cancelled");
    expect(mapAirLabsStatus("scheduled")).toBe("scheduled");
  });

  it("converts local wall-clock free-plan timestamps using airport timezones and SI units", () => {
    const leg = mapAirLabsToLeg(
      {
        flight_iata: "BA117",
        flight_icao: "BAW117",
        airline_iata: "BA",
        dep_iata: "LHR",
        arr_iata: "JFK",
        arr_baggage: "Carousel A10",
        dep_time: "2026-07-15 10:00", // BST (UTC+1) -> 09:00Z
        arr_time: "2026-07-15 13:00", // EDT (UTC-4) -> 17:00Z
        status: "en-route",
        lat: 51.4,
        lng: -20.1,
        alt: 10668,
        speed: 900,
        dir: 280,
        v_speed: 2,
      },
      {
        nowMs: Date.UTC(2026, 6, 15, 12, 0),
        originAirport: {
          iata: "LHR",
          icao: "EGLL",
          name: "Heathrow",
          city: "London",
          country: "UK",
          timezone: "Europe/London",
          lat: 51.47,
          lon: -0.45,
          elevationFt: 83,
          defaultMctMinutes: 60,
          terminalChangeExtraMinutes: 25,
          internationalExtraMinutes: 20,
          transferNote: "",
        },
        destinationAirport: {
          iata: "JFK",
          icao: "KJFK",
          name: "JFK",
          city: "New York",
          country: "US",
          timezone: "America/New_York",
          lat: 40.64,
          lon: -73.78,
          elevationFt: 13,
          defaultMctMinutes: 90,
          terminalChangeExtraMinutes: 25,
          internationalExtraMinutes: 30,
          transferNote: "",
        },
      }
    );

    expect(leg).not.toBeNull();
    expect(leg?.scheduledDepartureUtc).toBe("2026-07-15T09:00:00.000Z");
    expect(leg?.scheduledArrivalUtc).toBe("2026-07-15T17:00:00.000Z");
    expect(leg?.arrivalBaggage).toBe("A10");
    expect(leg?.dataSource).toBe("airlabs");
    expect(leg?.livePosition?.source).toBe("airlabs");
    expect(leg?.livePosition?.altitudeFt).toBe(35000);
    expect(leg?.livePosition?.groundSpeedKts).toBe(486);
    expect(leg?.livePosition?.verticalRateFpm).toBe(394);
  });

  it("classifies auth and quota errors cleanly", () => {
    expect(classifyAirLabsError("wrong_api_key", undefined, 401).status).toBe(401);
    expect(classifyAirLabsError("month_limit_exceeded", undefined, 429).status).toBe(429);
  });
});

describe("adsbLol adapter", () => {
  it("handles 'ground' alt_baro, space-padded callsigns, and seen_pos offset", () => {
    const now = Date.UTC(2026, 11, 23, 12, 0, 10);
    const match = parseAdsbLolAircraft(
      {
        hex: "400936",
        flight: "BAW117  ",
        r: "g-zbka",
        t: "b789",
        lat: 51.47,
        lon: -0.45,
        alt_baro: "ground",
        gs: 14,
        track: -10,
        baro_rate: 0,
        seen_pos: 5,
      },
      now
    );

    expect(match).not.toBeNull();
    expect(match?.callsign).toBe("BAW117");
    expect(match?.registration).toBe("G-ZBKA");
    expect(match?.livePosition.altitudeFt).toBe(0);
    expect(match?.livePosition.headingDeg).toBe(350);
    expect(match?.livePosition.updatedAtUtc).toBe(new Date(now - 5000).toISOString());
    expect(match?.livePosition.source).toBe("adsb.lol");
  });

  it("rejects out-of-range coordinates", () => {
    expect(parseAdsbLolAircraft({ lat: 99, lon: 0 })).toBeNull();
  });
});

describe("sanitizeErrorMessage key redaction", () => {
  it("redacts api_key and x-api-key headers", () => {
    expect(sanitizeErrorMessage("GET https://airlabs.co?api_key=abc123 failed")).not.toContain(
      "abc123"
    );
    expect(sanitizeErrorMessage("Header x-api-key: secret99 rejected")).not.toContain("secret99");
  });
});
