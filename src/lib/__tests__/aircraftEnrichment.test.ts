import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  lookupAircraftEnrichment,
  resetAircraftEnrichmentCache,
} from "../aircraftEnrichment";

describe("aircraftEnrichment", () => {
  beforeEach(() => {
    resetAircraftEnrichmentCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns null when no valid identifier is provided", async () => {
    expect(await lookupAircraftEnrichment({ hex: "BAD", reg: "N/A", callsign: "!" })).toBeNull();
  });

  it("fetches adsbdb metadata + route and Planespotters photo with safe HTTPS URLs", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("api.adsbdb.com")) {
        return new Response(
          JSON.stringify({
            response: {
              aircraft: {
                type: "Boeing 787-9",
                icao_type: "B789",
                manufacturer: "Boeing",
                mode_s: "406A91",
                registration: "G-ZBKA",
                registered_owner: "British Airways",
              },
              flightroute: {
                callsign: "BAW117",
                airline: { name: "British Airways" },
                origin: { iata_code: "LHR", icao_code: "EGLL", name: "Heathrow" },
                destination: { iata_code: "JFK", icao_code: "KJFK", name: "JFK" },
              },
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes("api.planespotters.net")) {
        return new Response(
          JSON.stringify({
            photos: [
              {
                thumbnail: { src: "https://t.plnspttrs.net/thumb.jpg" },
                thumbnail_large: { src: "https://t.plnspttrs.net/large.jpg" },
                link: "https://www.planespotters.net/photo/123456/g-zbka",
                photographer: "Jane Spotter",
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("not found", { status: 404 });
    });

    const result = await lookupAircraftEnrichment({
      hex: "406A91",
      reg: "G-ZBKA",
      callsign: "BAW117",
    });

    expect(result).not.toBeNull();
    expect(result?.typeName).toBe("Boeing 787-9");
    expect(result?.owner).toBe("British Airways");
    expect(result?.route?.originIata).toBe("LHR");
    expect(result?.route?.destIata).toBe("JFK");
    expect(result?.routeChecked).toBe(true);
    expect(result?.photo?.photographer).toBe("Jane Spotter");
    expect(result?.photo?.link).toContain("planespotters.net");

    const psCall = fetchSpy.mock.calls.find((c) => String(c[0]).includes("planespotters"));
    expect((psCall?.[1]?.headers as Record<string, string>)["User-Agent"]).toContain("AeroFlight3D");
  });
});
