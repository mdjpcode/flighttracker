import { describe, expect, it } from "vitest";
import { buildShareQuery, parseShareParams } from "../shareLink";
import type { Journey } from "../types";

const SAMPLE_LIVE_JOURNEY: Journey = {
  id: "j-live",
  travelerName: "MAN → AMS → PLQ",
  title: "MAN → AMS → PLQ",
  subtitle: "KL1072 · BT342",
  separateTickets: true,
  legs: [
    {
      id: "l1",
      flightNumber: "KL1072",
      callsign: "KLM1072",
      airline: "KLM",
      aircraft: "E190",
      registration: "PH-EXA",
      originIata: "MAN",
      destinationIata: "AMS",
      scheduledDepartureUtc: "2026-12-24T06:00:00.000Z",
      scheduledArrivalUtc: "2026-12-24T07:20:00.000Z",
      departureTerminal: "Terminal 2",
      departureGate: "TBD",
      arrivalTerminal: "Terminal TBD",
      arrivalGate: "TBD",
      status: "scheduled",
      delayMinutes: 0,
      cruiseAltitudeFt: 35000,
      cruiseSpeedKts: 440,
      dataSource: "aviationstack",
    },
    {
      id: "l2",
      flightNumber: "BT342",
      callsign: "BTI342",
      airline: "airBaltic",
      aircraft: "BCS3",
      registration: "YL-AAU",
      originIata: "AMS",
      destinationIata: "PLQ",
      scheduledDepartureUtc: "2026-12-24T09:10:00.000Z",
      scheduledArrivalUtc: "2026-12-24T11:20:00.000Z",
      departureTerminal: "Terminal TBD",
      departureGate: "TBD",
      arrivalTerminal: "Terminal TBD",
      arrivalGate: "TBD",
      status: "scheduled",
      delayMinutes: 0,
      cruiseAltitudeFt: 35000,
      cruiseSpeedKts: 440,
      dataSource: "aviationstack",
    },
  ],
};

describe("shareLink", () => {
  it("builds clean ?f1=&f2= query links for live-looked-up journeys", () => {
    const query = buildShareQuery(SAMPLE_LIVE_JOURNEY);
    expect(query).toBe("?f1=KL1072&f2=BT342&sep=1");

    const parsed = parseShareParams(new URLSearchParams(query));
    expect(parsed).toEqual({
      kind: "lookup",
      flights: ["KL1072", "BT342"],
      separateTickets: true,
    });
  });

  it("round-trips manual journeys via compact ?trip= payload", () => {
    const manualJourney: Journey = {
      ...SAMPLE_LIVE_JOURNEY,
      legs: SAMPLE_LIVE_JOURNEY.legs.map((l) => ({ ...l, dataSource: undefined })),
    };
    const query = buildShareQuery(manualJourney);
    expect(query.startsWith("?trip=")).toBe(true);

    const parsed = parseShareParams(new URLSearchParams(query));
    expect(parsed?.kind).toBe("manual");
    if (parsed?.kind === "manual") {
      expect(parsed.journey.separateTickets).toBe(true);
      expect(parsed.journey.legs).toHaveLength(2);
      expect(parsed.journey.legs[0].flightNumber).toBe("KL1072");
      expect(parsed.journey.legs[1].destinationIata).toBe("PLQ");
    }
  });

  it("rejects malformed or empty share params cleanly", () => {
    expect(parseShareParams(new URLSearchParams(""))).toBeNull();
    expect(parseShareParams(new URLSearchParams("?trip=not-valid-base64!!!"))).toBeNull();
    expect(parseShareParams(new URLSearchParams("?f1=@@@"))).toBeNull();
  });
});
