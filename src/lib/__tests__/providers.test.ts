import { describe, expect, it } from "vitest";
import { parseAdsbLolAircraft } from "../adsbLol";
import { sanitizeErrorMessage } from "../http";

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
    expect(sanitizeErrorMessage("GET https://example.com?api_key=abc123 failed")).not.toContain(
      "abc123"
    );
    expect(sanitizeErrorMessage("Header x-api-key: secret99 rejected")).not.toContain("secret99");
  });
});
