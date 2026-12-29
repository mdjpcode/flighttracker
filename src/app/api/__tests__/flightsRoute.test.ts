import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "../flights/route";
import { resetFlightsCache } from "@/lib/flightsService";

describe("/api/flights route", () => {
  const originalAsKey = process.env.AVIATIONSTACK_API_KEY;

  beforeEach(() => {
    resetFlightsCache();
    process.env.AVIATIONSTACK_API_KEY = "test_secret_key_xyz";
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalAsKey === undefined) {
      delete process.env.AVIATIONSTACK_API_KEY;
    } else {
      process.env.AVIATIONSTACK_API_KEY = originalAsKey;
    }
  });

  it("returns 400 for invalid flight numbers", async () => {
    const req = new NextRequest("http://localhost/api/flights?flight=!!!");
    const res = await GET(req);
    expect(res.status).toBe(400);
  });

  it("returns 503 when AVIATIONSTACK_API_KEY is set", async () => {
    delete process.env.AVIATIONSTACK_API_KEY;
    const req = new NextRequest("http://localhost/api/flights?flight=BA117");
    const res = await GET(req);
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/AVIATIONSTACK_API_KEY/);
  });

  it("queries flight_icao for 3-letter callsigns, uses limit=10, and enriches global airports", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [
              {
                flight_status: "landed",
                departure: { iata: "LGW", scheduled: "2026-12-22T07:00:00+00:00" },
                arrival: { iata: "PMI", scheduled: "2026-12-22T10:15:00+00:00" },
              },
              {
                flight_status: "active",
                flight: { iata: "U2801", icao: "EZY801" },
                airline: { name: "easyJet" },
                departure: {
                  iata: "LGW",
                  timezone: "Europe/London",
                  scheduled: "2026-12-23T07:00:00+00:00",
                },
                arrival: {
                  iata: "PMI",
                  timezone: "Europe/Madrid",
                  scheduled: "2026-12-23T10:15:00+00:00",
                },
              },
            ],
          }),
          { status: 200 }
        )
      )
      // ADSB.lol lookup for active flight without live GPS
      .mockResolvedValueOnce(new Response(JSON.stringify({ ac: [] }), { status: 200 }));

    const req = new NextRequest("http://localhost/api/flights?flight=EZY801");
    const res = await GET(req);
    expect(res.status).toBe(200);

    const calledUrl = String(fetchSpy.mock.calls[0]?.[0]);
    expect(calledUrl).toContain("flight_icao=EZY801");
    expect(calledUrl).toContain("limit=10");

    const body = (await res.json()) as {
      leg: { flightNumber: string; destinationAirport?: { icao: string } };
      source: string;
    };
    expect(body.source).toBe("aviationstack");
    expect(body.leg.flightNumber).toBe("U2801");
    expect(body.leg.destinationAirport?.icao).toBe("LEPA");
  });

  it("maps AviationStack JSON errors accurately and never leaks the API key", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: {
            code: "usage_limit_reached",
            message: "Monthly quota exceeded for access_key=test_secret_key_xyz",
          },
        }),
        { status: 429 }
      )
    );

    const req = new NextRequest("http://localhost/api/flights?flight=BA117");
    const res = await GET(req);
    expect(res.status).toBe(429);
    const body = (await res.json()) as { error: string };
    expect(body.error).not.toContain("test_secret_key_xyz");
    expect(body.error).toMatch(/monthly request limit/i);
  });

  it("returns stale cached data with warning when upstream returns 502 HTML", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [
              {
                flight_status: "active",
                flight: { iata: "BA117" },
                departure: { iata: "LHR", scheduled: "2026-12-23T08:30:00+00:00" },
                arrival: { iata: "JFK", scheduled: "2026-12-23T16:10:00+00:00" },
              },
            ],
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ ac: [] }), { status: 200 }))
      .mockResolvedValueOnce(new Response("<html>502 Bad Gateway</html>", { status: 502 }));

    const first = await GET(new NextRequest("http://localhost/api/flights?flight=BA117"));
    expect(first.status).toBe(200);

    // Advance clock past 10m TTL so second request hits upstream and triggers stale fallback
    const realNow = Date.now;
    vi.spyOn(Date, "now").mockImplementation(() => realNow() + 11 * 60_000);

    const second = await GET(new NextRequest("http://localhost/api/flights?flight=BA117"));
    expect(second.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    const body = (await second.json()) as { source: string; warning?: string };
    expect(body.source).toBe("aviationstack-stale");
    expect(body.warning).toMatch(/last fetched live data/i);
  });

  it("coalesces concurrent requests for the same flight into one upstream fetch", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementationOnce(async () => {
      await new Promise((r) => setTimeout(r, 30));
      return new Response(
        JSON.stringify({
          data: [
            {
              flight_status: "scheduled",
              flight: { iata: "AA1" },
              departure: { iata: "JFK", scheduled: "2026-12-23T12:00:00+00:00" },
              arrival: { iata: "LAX", scheduled: "2026-12-23T15:00:00+00:00" },
            },
          ],
        }),
        { status: 200 }
      );
    });

    const [r1, r2] = await Promise.all([
      GET(new NextRequest("http://localhost/api/flights?flight=AA1")),
      GET(new NextRequest("http://localhost/api/flights?flight=AA1")),
    ]);

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("rejects invalid calendar dates with 400", async () => {
    const res = await GET(
      new NextRequest("http://localhost/api/flights?flight=SK540&date=2026-02-31")
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/invalid travel date/i);
  });

  it("matches the requested travel date instead of today's active flight and reports available dates on 404", async () => {
    const payload = {
      data: [
        {
          flight_date: "2026-12-25",
          flight_status: "active",
          flight: { iata: "SK540", icao: "SAS540" },
          airline: { name: "SAS" },
          departure: {
            iata: "MAN",
            timezone: "Europe/London",
            scheduled: "2026-12-25T10:30:00+00:00",
          },
          arrival: {
            iata: "CPH",
            timezone: "Europe/Copenhagen",
            scheduled: "2026-12-25T13:20:00+00:00",
          },
        },
        {
          flight_date: "2026-12-26",
          flight_status: "scheduled",
          flight: { iata: "SK540", icao: "SAS540" },
          airline: { name: "SAS" },
          departure: {
            iata: "MAN",
            timezone: "Europe/London",
            scheduled: "2026-12-26T10:30:00+00:00",
          },
          arrival: {
            iata: "CPH",
            timezone: "Europe/Copenhagen",
            scheduled: "2026-12-26T13:20:00+00:00",
          },
        },
      ],
    };

    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify(payload), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(payload), { status: 200 }));

    const matchRes = await GET(
      new NextRequest("http://localhost/api/flights?flight=SK540&date=2026-12-26")
    );
    expect(matchRes.status).toBe(200);
    const matchBody = (await matchRes.json()) as {
      leg: { flightDate?: string; status: string };
    };
    expect(matchBody.leg.flightDate).toBe("2026-12-26");
    expect(matchBody.leg.status).toBe("scheduled");

    const missRes = await GET(
      new NextRequest("http://localhost/api/flights?flight=SK540&date=2026-12-29")
    );
    expect(missRes.status).toBe(404);
    const missBody = (await missRes.json()) as { error: string };
    expect(missBody.error).toContain("2026-12-29");
    expect(missBody.error).toContain("2026-12-25, 2026-12-26");
  });

  it("shares a dated miss across auto and manual refresh for only one minute", async () => {
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json({ data: [], response: null })
    );
    const request = (day: number, mode: string) => GET(new NextRequest(
      `http://localhost/api/flights?flight=SK542&date=2026-12-${day}&refresh=${mode}`
    ));
    expect((await request(26, "auto")).status).toBe(404);
    expect((await request(26, "1")).status).toBe(404);
    expect(spy).toHaveBeenCalledTimes(1);
    await request(27, "1");
    expect(spy).toHaveBeenCalledTimes(2);
    clock.mockReturnValue(now + 60_000);
    await request(26, "1");
    expect(spy).toHaveBeenCalledTimes(3);
  });

  it.each([
    ["usage_limit_reached", 6 * 3600_000],
    ["rate_limit_reached", 60_000],
  ] as const)("waits before retrying %s across flights", async (code, cooldown) => {
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json({ error: { code } }, { status: 429 })
    );
    const request = (flight: string) => GET(new NextRequest("http://localhost/api/flights?flight=" + flight));
    expect((await request("SK542")).status).toBe(429);
    clock.mockReturnValue(now + cooldown - 1);
    expect((await request("KL8502")).status).toBe(429);
    expect(spy).toHaveBeenCalledTimes(1);
    clock.mockReturnValue(now + cooldown);
    await request("KL8502");
    expect(spy).toHaveBeenCalledTimes(2);
  });
});
