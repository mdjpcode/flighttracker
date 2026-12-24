import { describe, expect, it } from "vitest";
import { getAirport } from "../airports";
import { classifyInboundPosition } from "../inboundAircraft";

const MAN = getAirport("MAN")!;

describe("classifyInboundPosition", () => {
  it("reports plane is at origin when on the ground within 6 miles", () => {
    const status = classifyInboundPosition({
      origin: MAN,
      registration: "PH-EXA",
      match: {
        onGround: true,
        registration: "PH-EXA",
        livePosition: {
          lat: MAN.lat + 0.005,
          lon: MAN.lon + 0.005,
          altitudeFt: 0,
          groundSpeedKts: 0,
          headingDeg: 0,
          verticalRateFpm: 0,
          updatedAtUtc: "2026-12-24T08:00:00.000Z",
          source: "adsb.lol",
        },
      },
    });
    expect(status.state).toBe("at_origin");
    expect(status.headline).toBe("Plane is at MAN");
  });

  it("reports inbound flight airborne when heading toward origin", () => {
    const status = classifyInboundPosition({
      origin: MAN,
      registration: "PH-EXA",
      routeOriginIata: "AMS",
      routeDestIata: "MAN",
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
    expect(status.headline).toMatch(/Inbound plane airborne/);
    expect(status.detail).toContain("KLM1071 (AMS → MAN)");
  });

  it("warns when assigned aircraft is still on the ground far away", () => {
    const AMS = getAirport("AMS")!;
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
    expect(status.headline).toBe("Plane not at MAN yet");
  });
});
