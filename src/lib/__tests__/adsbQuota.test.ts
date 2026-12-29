import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fetchAdsbLolByAircraft, fetchAdsbLolPosition, resetAdsbLolCache } from "../adsbLol";

const start = Date.parse("2026-12-26T00:00:00Z");
const lookup = (i: number) => fetchAdsbLolByAircraft({ hex: i.toString(16).padStart(6, "0") });

beforeEach(() => {
  resetAdsbLolCache();
  vi.stubEnv("ADSBLOL_API_KEY", "dummy-key");
  vi.spyOn(Date, "now").mockReturnValue(start);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  resetAdsbLolCache();
});

it.each(["90", new Date(start + 90000).toUTCString()])("honours Retry-After %s across lookup types", async (value) => {
  const spy = vi.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": value } }))
    .mockResolvedValueOnce(Response.json({ ac: [{ lat: 52, lon: 4 }] }));
  await fetchAdsbLolPosition({ callsign: "KLM123", registration: "PH-ABC" });
  vi.mocked(Date.now).mockReturnValue(start + 89999);
  await lookup(1);
  expect(spy).toHaveBeenCalledTimes(1);
  expect(spy).toHaveBeenCalledWith("https://api.adsb.lol/v2/callsign/KLM123",
    expect.objectContaining({ headers: expect.objectContaining({ "x-api-key": "dummy-key" }) }));
  vi.mocked(Date.now).mockReturnValue(start + 90000);
  expect((await lookup(1))?.livePosition.source).toBe("adsb.lol");
  expect(spy).toHaveBeenCalledTimes(2);
});

it("caps bursts and hourly requests, then resets the daily allowance at UTC midnight", async () => {
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ ac: [] }));
  for (let hour = 0; hour < 4; hour++) {
    for (let batch = 0; batch < 16; batch++) {
      vi.mocked(Date.now).mockReturnValue(start + hour * 3600000 + batch * 30000);
      await Promise.all(Array.from({ length: 21 }, (_, i) => lookup(i)));
      if (hour === 0 && batch === 0) expect(spy).toHaveBeenCalledTimes(20);
    }
    expect(spy).toHaveBeenCalledTimes(Math.min(1000, (hour + 1) * 300));
  }
  vi.mocked(Date.now).mockReturnValue(start + 86400000);
  await lookup(1);
  expect(spy).toHaveBeenCalledTimes(1001);
});
