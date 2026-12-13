import { describe, expect, it } from "vitest";
import { getAirport } from "../airports";
import {
  altitudeAtProgressFt,
  buildFlightRoutePoints,
  greatCircleDistanceNm,
  headingToCompass,
} from "../flightMath";

describe("flightMath utilities", () => {
  it("computes accurate great-circle distance for LHR to JFK (~2,990-3,010 NM)", () => {
    const lhr = getAirport("LHR")!;
    const jfk = getAirport("JFK")!;
    const nm = greatCircleDistanceNm(lhr.lat, lhr.lon, jfk.lat, jfk.lon);
    expect(nm).toBeGreaterThan(2980);
    expect(nm).toBeLessThan(3020);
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

  it("builds 3D route points matching requested segment count", () => {
    const lhr = getAirport("LHR")!;
    const dxb = getAirport("DXB")!;
    const pts = buildFlightRoutePoints(lhr, dxb, 39000, 32);
    expect(pts).toHaveLength(33);
    expect(pts[0].lat).toBeCloseTo(lhr.lat, 3);
    expect(pts[pts.length - 1].lat).toBeCloseTo(dxb.lat, 3);
  });

  it("maps bearings to 16-point compass directions", () => {
    expect(headingToCompass(0)).toBe("N");
    expect(headingToCompass(90)).toBe("E");
    expect(headingToCompass(284)).toBe("WNW");
    expect(headingToCompass(359)).toBe("N");
  });
});
