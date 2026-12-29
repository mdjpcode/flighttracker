import { expect, it, vi } from "vitest";
import { mapAviationStackToLeg } from "../aviationStack";
import { mapAirLabsToLeg } from "../airLabs";
import { getAirport } from "../airports";
import { assessConnections, computeJourneyLegs } from "../connectionRisk";
import { buildWhatsAppSummaryText } from "../whatsappSummary";
import { checkInboundAircraft } from "../inboundAircraft";
import { buildManualFlightLeg, createEmptyLegDraft } from "../journeySetup";
import { lookupAirportServer } from "../airportLookup";

const inbound = mapAviationStackToLeg({
  flight_status: "landed",
  departure: { iata: "MAN", scheduled: "2026-01-01T08:00Z", actual: "2026-01-01T08:20Z", delay: 20 },
  arrival: { iata: "CPH", scheduled: "2026-01-01T10:00Z", actual: "2026-01-01T10:00Z" },
})!;

it("preserves a confirmed on-time landing after a delayed departure", () => {
  const outbound = mapAviationStackToLeg({
    departure: { iata: "CPH", scheduled: "2026-01-01T11:15Z" },
    arrival: { iata: "PLQ", scheduled: "2026-01-01T12:15Z", delay: 10 },
  })!;
  const legs = computeJourneyLegs([inbound, outbound]);
  expect(legs[0].effectiveDelayMinutes).toBe(0);
  expect(assessConnections(legs)[0].effectiveBufferMinutes).toBe(75);
});

it("uses the local departure day for a UTC-only AirLabs response", () => {
  const leg = mapAirLabsToLeg({
    dep_iata: "CPH", arr_iata: "PLQ", dep_time_utc: "2026-07-10 22:30", arr_time_utc: "2026-07-10 23:30",
  }, { originAirport: getAirport("CPH") });
  expect(leg?.flightDate).toBe("2026-07-11");
});

it("converts a custom airport using its own timezone", async () => {
  const draft = { ...createEmptyLegDraft("VNO", "MAN", "1", "FR123"),
    departureDate: "2026-07-11", departureTime: "12:00", arrivalTime: "14:00" };
  const airport = await lookupAirportServer("VNO");
  expect(buildManualFlightLeg(draft, "Flight", { VNO: airport! }).leg?.scheduledDepartureUtc)
    .toBe("2026-07-11T09:00:00.000Z");
});

it("warns instead of promising an on-time arrival after diversion", () => {
  const text = buildWhatsAppSummaryText(computeJourneyLegs([{ ...inbound, status: "diverted" }]), null);
  expect(text).toContain("diverted");
  expect(text).not.toMatch(/on time/i);
});

it("recognizes an aircraft grounded at MAN from fallback coordinates", async () => {
  vi.stubEnv("AIRLABS_API_KEY", "test");
  const mock = vi.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ ac: [] }))
    .mockResolvedValueOnce(Response.json({ response: [{
      dep_iata: "MAN", arr_iata: "AMS", status: "scheduled", lat: 53.3537, lng: -2.275,
    }] }));
  try {
    expect((await checkInboundAircraft({ originIata: "MAN", registration: "PH-XYZ" })).state).toBe("at_origin");
  } finally {
    mock.mockRestore();
    vi.unstubAllEnvs();
  }
});

it("expires stale GPS independently of schedule refreshes", () => {
  const now = Date.parse("2026-01-01T09:30Z");
  const leg = mapAviationStackToLeg({
    flight_status: "active",
    departure: { iata: "MAN", scheduled: "2026-01-01T08:00Z" },
    arrival: { iata: "CPH", scheduled: "2026-01-01T10:00Z" },
    live: { latitude: 55, longitude: 10, updated: "2026-01-01T09:28Z" },
  }, now)!;
  expect(computeJourneyLegs([leg], now - 1)[0].livePosition).toBeDefined();
  expect(computeJourneyLegs([leg], now)[0].livePosition).toBeUndefined();
});
