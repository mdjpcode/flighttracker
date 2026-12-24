import { describe, expect, it } from "vitest";
import {
  buildFlightradar24Url,
  formatRelativeAge,
  normalizeRegistration,
} from "../inboundHelpers";

describe("normalizeRegistration", () => {
  it("normalizes valid tail numbers and rejects placeholders or invalid characters", () => {
    expect(normalizeRegistration(" ph-exa ")).toBe("PH-EXA");
    expect(normalizeRegistration("G-EZTH")).toBe("G-EZTH");
    expect(normalizeRegistration("N12345")).toBe("N12345");
    expect(normalizeRegistration("N/A")).toBeUndefined();
    expect(normalizeRegistration("n/a")).toBeUndefined();
    expect(normalizeRegistration("")).toBeUndefined();
    expect(normalizeRegistration("A")).toBeUndefined();
    expect(normalizeRegistration("PH EXA!")).toBeUndefined();
    expect(normalizeRegistration(null)).toBeUndefined();
  });
});

describe("buildFlightradar24Url", () => {
  it("prefers the aircraft registration URL when valid", () => {
    expect(
      buildFlightradar24Url({ registration: "PH-EXA", flightNumber: "KL1072" })
    ).toBe("https://www.flightradar24.com/data/aircraft/ph-exa");
  });

  it("falls back to the flight number URL when tail is missing or N/A", () => {
    expect(
      buildFlightradar24Url({ registration: "N/A", flightNumber: " kl 1072 " })
    ).toBe("https://www.flightradar24.com/data/flights/kl1072");
  });

  it("returns null when neither registration nor flight number is valid", () => {
    expect(
      buildFlightradar24Url({ registration: "", flightNumber: "???" })
    ).toBeNull();
  });
});

describe("formatRelativeAge", () => {
  const now = Date.parse("2026-12-24T12:00:00.000Z");

  it("formats recent timestamps cleanly", () => {
    expect(formatRelativeAge("2026-12-24T11:59:55.000Z", now)).toBe("just now");
    expect(formatRelativeAge("2026-12-24T11:59:35.000Z", now)).toBe("25s ago");
    expect(formatRelativeAge("2026-12-24T11:55:00.000Z", now)).toBe("5m ago");
    expect(formatRelativeAge("2026-12-24T10:00:00.000Z", now)).toBe("2h ago");
    expect(formatRelativeAge("invalid", now)).toBeNull();
    expect(formatRelativeAge(undefined, now)).toBeNull();
  });
});
