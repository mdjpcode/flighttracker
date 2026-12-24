import { describe, expect, it, vi } from "vitest";
import { findNearestAirport, getAirport } from "../airports";
import { checkInboundAircraft, classifyInboundPosition } from "../inboundAircraft";

const MAN = getAirport("MAN")!;
const AMS = getAirport("AMS")!;
const CDG = getAirport("CDG")!;

describe("classifyInboundPosition", () => {
  it("reports plane is at origin with full progress when on the ground within 6 miles", () => {
    const status = classifyInboundPosition({
      origin: MAN,
      registration: "PH-EXA",
      routeOriginIata: "AMS",
      routeDestIata: "MAN",
      match: {
        onGround: true,
        registration: "PH-EXA",
        livePosition: {
          lat: MAN.lat + 0.005,
          lon: MAN.lon + 0.005,
          altitudeFt: 0,
          groundSpeedKts: 0,
          headingDeg: 78,
          verticalRateFpm: 0,
          updatedAtUtc: "2026-12-24T08:00:00.000Z",
          source: "adsb.lol",
        },
      },
    });
    expect(status.state).toBe("at_origin");
    expect(status.headline).toBe("Plane is at Manchester (MAN)");
    expect(status.currentAirport?.iata).toBe("MAN");
    expect(status.routeProgressPct).toBe(100);
    expect(status.altitudeFt).toBe(0);
    expect(status.groundSpeedKts).toBe(0);
  });

  it("reports inbound flight approaching with telemetry, ETA estimate, and progress", () => {
    const status = classifyInboundPosition({
      origin: MAN,
      registration: "PH-EXA",
      routeOriginIata: "AMS",
      routeDestIata: "MAN",
      routeOriginAirport: AMS,
      routeDestAirport: MAN,
      match: {
        onGround: false,
        callsign: "KLM1071",
        registration: "PH-EXA",
        livePosition: {
          lat: 52.8,
          lon: 1.5,
          altitudeFt: 24000,
          groundSpeedKts: 380,
          headingDeg: 280,
          verticalRateFpm: -1200,
          updatedAtUtc: "2026-12-24T08:00:00.000Z",
          source: "adsb.lol",
        },
      },
    });
    expect(status.state).toBe("approaching");
    expect(status.headline).toBe("Inbound plane is on its way");
    expect(status.detail).toContain("KLM1071 (AMS → MAN)");
    expect(status.altitudeFt).toBe(24000);
    expect(status.groundSpeedKts).toBe(380);
    expect(status.estimatedMinutesOut).toBeGreaterThan(0);
    expect(status.routeProgressPct).toBeGreaterThan(30);
    expect(status.routeProgressPct).toBeLessThan(80);
  });

  it("names the parked airport when the aircraft is on the ground elsewhere", () => {
    const status = classifyInboundPosition({
      origin: MAN,
      registration: "PH-EXA",
      routeOriginIata: "MAN",
      routeDestIata: "AMS",
      match: {
        onGround: true,
        registration: "PH-EXA",
        livePosition: {
          lat: AMS.lat,
          lon: AMS.lon,
          altitudeFt: 0,
          groundSpeedKts: 0,
          headingDeg: 0,
          verticalRateFpm: 0,
          updatedAtUtc: "2026-12-24T08:00:00.000Z",
          source: "adsb.lol",
        },
      },
    });
    expect(status.state).toBe("elsewhere");
    expect(status.headline).toBe("Plane is parked at Amsterdam (AMS)");
    expect(status.currentAirport?.iata).toBe("AMS");
  });

  it("shows route headline when airborne on a different leg", () => {
    const status = classifyInboundPosition({
      origin: MAN,
      registration: "PH-EXA",
      routeOriginIata: "CDG",
      routeDestIata: "AMS",
      routeOriginAirport: CDG,
      routeDestAirport: AMS,
      match: {
        onGround: false,
        callsign: "KLM1230",
        registration: "PH-EXA",
        livePosition: {
          lat: 49.72,
          lon: 3.12,
          altitudeFt: 11200,
          groundSpeedKts: 295,
          headingDeg: 24,
          verticalRateFpm: 1500,
          updatedAtUtc: "2026-12-24T08:00:00.000Z",
          source: "adsb.lol",
        },
      },
    });
    expect(status.state).toBe("elsewhere");
    expect(status.headline).toBe("Plane is flying CDG → AMS");
    expect(status.estimatedMinutesOut).toBeUndefined();
    expect(status.routeProgressPct).toBeGreaterThan(10);
    expect(status.routeProgressPct).toBeLessThan(90);
  });
});

describe("checkInboundAircraft unavailable reasons", () => {
  it("flags unassigned when neither reg nor hex is valid", async () => {
    const status = await checkInboundAircraft({
      originIata: "MAN",
      registration: "N/A",
    });
    expect(status.state).toBe("unavailable");
    expect(status.reason).toBe("unassigned");
    expect(status.originIata).toBe("MAN");
  });

  it("flags no_signal when tail is known but ADSB.lol returns empty", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ac: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      );

    try {
      const status = await checkInboundAircraft({
        originIata: "MAN",
        registration: "ZZ-999",
      });
      expect(status.state).toBe("unavailable");
      expect(status.reason).toBe("no_signal");
      expect(status.registration).toBe("ZZ-999");
      expect(status.headline).toBe("No live signal for ZZ-999");
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

describe("findNearestAirport", () => {
  it("matches a nearby curated airport and ignores open ocean", () => {
    expect(findNearestAirport(AMS.lat + 0.01, AMS.lon - 0.01)?.airport.iata).toBe("AMS");
    expect(findNearestAirport(54.0, 2.0)).toBeNull();
    expect(findNearestAirport(Number.NaN, 2.0)).toBeNull();
  });
});
