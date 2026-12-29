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
  it("flags unassigned with honest wording when reg, hex, and callsign are missing", async () => {
    const status = await checkInboundAircraft({
      originIata: "MAN",
      registration: "N/A",
    });
    expect(status.state).toBe("unavailable");
    expect(status.reason).toBe("unassigned");
    expect(status.headline).toBe("Tail number not in free feed");
    expect(status.detail).toMatch(/Flightradar24/i);
    expect(status.originIata).toBe("MAN");
  });

  it("falls back to ADSB.lol callsign lookup when tail and hex are missing", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ac: [
              {
                hex: "484F12",
                flight: "KLM1071 ",
                r: "PH-EXZ",
                lat: MAN.lat + 0.004,
                lon: MAN.lon + 0.004,
                alt_baro: "ground",
                gs: 0,
                track: 90,
                seen_pos: 2,
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
      // adsbdb route lookup triggered for matched callsign
      .mockResolvedValueOnce(new Response(JSON.stringify({}), { status: 404 }));

    try {
      const status = await checkInboundAircraft({
        originIata: "MAN",
        registration: "N/A",
        scheduledCallsign: "KLM1071",
      });
      expect(status.state).toBe("at_origin");
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(status.registration).toBe("PH-EXZ");
      expect(status.headline).toBe("Plane is at Manchester (MAN)");
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("returns honest missing-tail wording when callsign fallback also returns empty", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ ac: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );

    try {
      const status = await checkInboundAircraft({
        originIata: "MAN",
        registration: "N/A",
        scheduledCallsign: "SAS540",
      });
      expect(status.state).toBe("unavailable");
      expect(status.reason).toBe("unassigned");
      expect(status.headline).toBe("Tail number not in free feed");
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("saves AirLabs quota on automatic checks when ADSB has no signal", async () => {
    vi.stubEnv("AIRLABS_API_KEY", "test");
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ ac: [] }));
    try {
      const target = { originIata: "MAN", registration: "G-ABCD" };
      await checkInboundAircraft({ ...target, allowAirLabs: false });
      expect(spy.mock.calls.some(([url]) => String(url).includes("airlabs.co/"))).toBe(false);
      await checkInboundAircraft(target);
      expect(spy.mock.calls.some(([url]) => String(url).includes("airlabs.co/"))).toBe(true);
    } finally {
      spy.mockRestore();
      vi.unstubAllEnvs();
    }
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
