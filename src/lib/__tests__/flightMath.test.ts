import { describe, expect, it } from "vitest";
import { getAirport } from "../airports";
import {
  altitudeAtProgressFt,
  buildFlightRoutePoints,
  computeLegTelemetry,
  greatCircleDistanceNm,
  headingToCompass,
} from "../flightMath";
import type { ComputedLeg } from "../types";

describe("flightMath utilities", () => {
  it("computes accurate great-circle distance for LHR to JFK (~2,990-3,010 NM)", () => {
    const lhr = getAirport("LHR")!;
    const jfk = getAirport("JFK")!;
    const nm = greatCircleDistanceNm(lhr.lat, lhr.lon, jfk.lat, jfk.lon);
    expect(nm).toBeGreaterThan(2980);
    expect(nm).toBeLessThan(3020);
  });

  it("handles trans-Pacific antimeridian routes cleanly", () => {
    const syd = getAirport("SYD")!;
    const lax = getAirport("LAX")!;
    const pts = buildFlightRoutePoints(syd, lax, 39000, 32);
    expect(pts).toHaveLength(33);
    expect(pts.every((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon))).toBe(true);
    const nm = greatCircleDistanceNm(syd.lat, syd.lon, lax.lat, lax.lon);
    expect(nm).toBeGreaterThan(6400);
    expect(nm).toBeLessThan(6600);
  });

  it("prefers real livePosition telemetry when provided", () => {
    const lhr = getAirport("LHR")!;
    const jfk = getAirport("JFK")!;
    const leg: ComputedLeg = {
      id: "ba117",
      flightNumber: "BA117",
      callsign: "BAW117",
      airline: "British Airways",
      aircraft: "A35K",
      registration: "G-XWBA",
      originIata: "LHR",
      destinationIata: "JFK",
      scheduledDepartureUtc: "2026-12-23T08:30:00.000Z",
      scheduledArrivalUtc: "2026-12-23T16:10:00.000Z",
      estimatedDepartureUtc: "2026-12-23T08:30:00.000Z",
      estimatedArrivalUtc: "2026-12-23T16:10:00.000Z",
      departureTerminal: "Terminal 5",
      departureGate: "B38",
      arrivalTerminal: "Terminal 8",
      arrivalGate: "B14",
      status: "in_flight",
      delayMinutes: 0,
      effectiveDelayMinutes: 0,
      durationMinutes: 460,
      progress: 0.2,
      cruiseAltitudeFt: 37000,
      cruiseSpeedKts: 480,
      livePosition: {
        lat: 51.5,
        lon: -35.0,
        altitudeFt: 38000,
        groundSpeedKts: 492,
        headingDeg: -85,
        verticalRateFpm: 0,
        updatedAtUtc: "2026-12-23T12:00:00.000Z",
      },
    };

    const telemetry = computeLegTelemetry(leg, lhr, jfk, 0.2);
    expect(telemetry.isLivePosition).toBe(true);
    expect(telemetry.lat).toBe(51.5);
    expect(telemetry.lon).toBe(-35.0);
    expect(telemetry.altitudeFt).toBe(38000);
    expect(telemetry.headingDeg).toBe(275);
    expect(telemetry.altitudeProfile).toHaveLength(25);
  });

  it("clamps altitude profile cleanly at endpoints and climbs to cruise", () => {
    expect(altitudeAtProgressFt(-0.2, 37000, 83, 13)).toBe(83);
    expect(altitudeAtProgressFt(0, 37000, 83, 13)).toBe(83);
    expect(altitudeAtProgressFt(1, 37000, 83, 13)).toBe(13);
    expect(altitudeAtProgressFt(1.5, 37000, 83, 13)).toBe(13);

    const mid = altitudeAtProgressFt(0.5, 37000, 83, 13);
    expect(mid).toBeGreaterThanOrEqual(37000);
    expect(mid).toBeLessThanOrEqual(38000);
  });

  it("maps bearings including negative and wrapped angles to 16-point compass directions", () => {
    expect(headingToCompass(0)).toBe("N");
    expect(headingToCompass(90)).toBe("E");
    expect(headingToCompass(284)).toBe("WNW");
    expect(headingToCompass(-90)).toBe("W");
    expect(headingToCompass(359)).toBe("N");
  });
});
