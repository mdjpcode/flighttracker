import { describe, expect, it, vi } from "vitest";
import { mergeSharedJourney, buildShareQuery, copyShareLink, parseShareParams } from "../shareLink";
import type { Journey } from "../types";

const SAMPLE_LIVE_JOURNEY: Journey = {
  id: "j-live",
  travelerName: "MAN → AMS → PLQ",
  title: "MAN → AMS → PLQ",
  subtitle: "KL1072 · BT342",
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
    expect(query).toBe("?f1=KL1072&f2=BT342");

    const parsed = parseShareParams(new URLSearchParams(query));
    expect(parsed).toEqual({
      kind: "lookup",
      flights: ["KL1072", "BT342"],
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
      expect(parsed.journey.travelDate).toBe("2026-12-24");
      expect(parsed.journey.legs[1].flightDate).toBe("2026-12-24");
      expect(parsed.journey.legs).toHaveLength(2);
      expect(parsed.journey.legs[0].flightNumber).toBe("KL1072");
      expect(parsed.journey.legs[1].destinationIata).toBe("PLQ");
    }
  });

  it("round-trips live journeys with travelDate and overnight Flight 2 date", () => {
    const datedJourney: Journey = {
      ...SAMPLE_LIVE_JOURNEY,
      travelDate: "2026-12-26",
      legs: SAMPLE_LIVE_JOURNEY.legs.map((l) => ({ ...l, flightDate: "2026-12-26" })),
    };
    const query = buildShareQuery(datedJourney);
    expect(query).toBe("?f1=KL1072&f2=BT342&date=2026-12-26");
    expect(parseShareParams(new URLSearchParams(query))).toEqual({
      kind: "lookup",
      flights: ["KL1072", "BT342"],
      date: "2026-12-26",
    });

    const overnightJourney: Journey = {
      ...SAMPLE_LIVE_JOURNEY,
      travelDate: "2026-12-26",
      legs: [
        { ...SAMPLE_LIVE_JOURNEY.legs[0], flightDate: "2026-12-26" },
        { ...SAMPLE_LIVE_JOURNEY.legs[1], flightDate: "2026-12-27" },
      ],
    };
    const overnightQuery = buildShareQuery(overnightJourney);
    expect(overnightQuery).toBe("?f1=KL1072&f2=BT342&date=2026-12-26&d2=2026-12-27");
    expect(parseShareParams(new URLSearchParams(overnightQuery))).toEqual({
      kind: "lookup",
      flights: ["KL1072", "BT342"],
      date: "2026-12-26",
      flightDates: ["2026-12-26", "2026-12-27"],
    });
  });

  it("rejects malformed or empty share params cleanly", () => {
    expect(parseShareParams(new URLSearchParams(""))).toBeNull();
    expect(parseShareParams(new URLSearchParams("?trip=not-valid-base64!!!"))).toBeNull();
    expect(parseShareParams(new URLSearchParams("?f1=@@@"))).toBeNull();
    expect(parseShareParams(new URLSearchParams("?f1=SK540&date=2026-02-31"))).toEqual({
      kind: "lookup",
      flights: ["SK540"],
    });
  });
});

function createMockDocument(execResult: boolean | Error) {
  const textarea = {
    value: "",
    style: {} as Record<string, string>,
    setAttribute: vi.fn(),
    focus: vi.fn(),
    select: vi.fn(),
    setSelectionRange: vi.fn(),
    remove: vi.fn(),
  };
  const body = {
    appendChild: vi.fn(),
  };
  const execCommand = vi.fn(() => {
    if (execResult instanceof Error) throw execResult;
    return execResult;
  });

  const documentMock = {
    body,
    createElement: vi.fn(() => textarea),
    execCommand,
  } as unknown as Pick<Document, "body" | "createElement" | "execCommand">;

  return { documentMock, textarea, body, execCommand };
}

describe("copyShareLink", () => {
  const url = "https://example.com/?f1=KL1072&f2=BT342";

  it("returns false for empty or whitespace URLs without touching clipboard", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    expect(await copyShareLink("   ", { clipboard: { writeText } })).toBe(false);
    expect(writeText).not.toHaveBeenCalled();
  });

  it("copies directly using Clipboard API when available", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const { documentMock, execCommand } = createMockDocument(true);

    expect(
      await copyShareLink(url, {
        clipboard: { writeText },
        document: documentMock,
      })
    ).toBe(true);
    expect(writeText).toHaveBeenCalledWith(url);
    expect(execCommand).not.toHaveBeenCalled();
  });

  it("falls back to textarea execCommand when Clipboard API rejects", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("Permission denied"));
    const { documentMock, textarea, body, execCommand } = createMockDocument(true);

    expect(
      await copyShareLink(url, {
        clipboard: { writeText },
        document: documentMock,
      })
    ).toBe(true);
    expect(textarea.value).toBe(url);
    expect(body.appendChild).toHaveBeenCalledWith(textarea);
    expect(textarea.focus).toHaveBeenCalled();
    expect(textarea.select).toHaveBeenCalled();
    expect(textarea.setSelectionRange).toHaveBeenCalledWith(0, url.length);
    expect(execCommand).toHaveBeenCalledWith("copy");
    expect(textarea.remove).toHaveBeenCalled();
  });

  it("falls back to textarea execCommand when Clipboard API is unavailable", async () => {
    const { documentMock, textarea, execCommand } = createMockDocument(true);

    expect(
      await copyShareLink(url, {
        clipboard: undefined,
        document: documentMock,
      })
    ).toBe(true);
    expect(execCommand).toHaveBeenCalledWith("copy");
    expect(textarea.remove).toHaveBeenCalled();
  });

  it("returns false and removes textarea when fallback copy fails", async () => {
    const { documentMock, textarea } = createMockDocument(false);
    expect(await copyShareLink(url, { document: documentMock })).toBe(false);
    expect(textarea.remove).toHaveBeenCalled();

    const throwing = createMockDocument(new Error("execCommand failed"));
    expect(await copyShareLink(url, { document: throwing.documentMock })).toBe(false);
    expect(throwing.textarea.remove).toHaveBeenCalled();
  });

  it("returns false when neither Clipboard API nor document is available", async () => {
    expect(await copyShareLink(url, {})).toBe(false);
  });
});

it("keeps other saved journeys and deduplicates repeated shared links", () => {
  const other = { ...SAMPLE_LIVE_JOURNEY, id: "other", legs: SAMPLE_LIVE_JOURNEY.legs.slice(1) };
  const first = mergeSharedJourney([other], SAMPLE_LIVE_JOURNEY);
  const second = mergeSharedJourney(first, { ...SAMPLE_LIVE_JOURNEY, id: "new" });
  expect(second.map(t => t.id)).toEqual(["j-live", "other"]);
});
