import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resetFlightsCache } from "@/lib/flightsService";
import { GET } from "../flights/route";
import { GET as health } from "../health/route";

const record = {
  number: "SK 542", status: "Boarding", callSign: "SAS542",
  departure: {
    airport: { iata: "CPH" }, gate: "B5",
    scheduledTime: { local: "2026-12-26 00:30+01:00", utc: "2026-12-25 23:30Z" },
    revisedTime: { utc: "2026-12-25 23:45Z" },
  },
  arrival: {
    airport: { iata: "PLQ" }, baggageBelt: "Belt 2",
    scheduledTime: { local: "2026-12-26 02:35+02:00", utc: "2026-12-26 00:35Z" },
  },
};
const request = (extra = "") => GET(new NextRequest(
  "http://localhost/api/flights?flight=SK542&date=2026-12-26" + extra
));

beforeEach(() => {
  resetFlightsCache();
  vi.stubEnv("AERODATABOX_API_KEY", "direct-test-secret");
  vi.stubEnv("AVIATIONSTACK_API_KEY", undefined);
  vi.stubEnv("AIRLABS_API_KEY", undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("uses Direct with a server-only header and departure-local date, then caches", async () => {
  const spy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json([record]));
  expect(await (await health()).json()).toMatchObject({ aeroDataBoxConfigured: true });
  const body = await (await request()).json();
  expect(spy).toHaveBeenCalledWith(
    "https://api.aerodatabox.com/flights/number/SK542/2026-12-26?dateLocalRole=Departure",
    expect.objectContaining({ headers: expect.objectContaining({ "X-Api-Key": "direct-test-secret" }) })
  );
  expect(JSON.stringify(body)).not.toContain("direct-test-secret");
  expect(body).toMatchObject({ source: "aerodatabox", leg: {
    dataSource: "aerodatabox", flightDate: "2026-12-26", departureGate: "B5",
    departureDelayMinutes: 15, arrivalBaggage: "2", status: "boarding",
    scheduledDepartureUtc: "2026-12-25T23:30:00.000Z",
  }});
  expect((await (await request()).json()).source).toBe("aerodatabox-cache");
  expect(spy).toHaveBeenCalledTimes(1);
});

it("rejects other flight numbers, incomplete records and wrong departure dates", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json([
    { ...record, number: "SK543" }, { ...record, arrival: null },
    { ...record, departure: { ...record.departure, scheduledTime: {
      local: "2026-12-25 23:30", utc: "2026-12-25 22:30Z",
    }}},
  ]));
  expect((await request()).status).toBe(404);
});

it("uses Direct when AirLabs is limited during automatic refresh", async () => {
  vi.stubEnv("AIRLABS_API_KEY", "al-test");
  const spy = vi.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockResolvedValueOnce(Response.json([record]));
  expect((await (await request("&refresh=auto")).json()).source).toBe("aerodatabox");
  expect(String(spy.mock.calls[0][0])).toContain("airlabs.co/");
});

it("falls back after a Direct quota error without exposing the response", async () => {
  vi.stubEnv("AIRLABS_API_KEY", "al-test");
  const spy = vi.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(new Response("direct-test-secret", { status: 429 }))
    .mockResolvedValueOnce(Response.json({ response: {
      flight_iata: "SK542", dep_iata: "CPH", arr_iata: "PLQ",
      dep_time: "2026-12-26 00:30", arr_time: "2026-12-26 02:35", status: "scheduled",
    }}));
  const body = await (await request()).json();
  expect(body.source).toBe("airlabs");
  expect(JSON.stringify(body)).not.toContain("direct-test-secret");
  expect(spy).toHaveBeenCalledTimes(2);
});

it.each([
  ["GateClosed", "gate_closed"],
  ["CanceledUncertain", "possible_cancellation"],
])("retains the operational warning for %s", async (status, statusDetail) => {
  vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json([{ ...record, status }]));
  expect((await (await request()).json()).leg.statusDetail).toBe(statusDetail);
});
