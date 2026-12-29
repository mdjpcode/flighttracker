import { describe, expect, it } from "vitest";
import { isValidIsoTimestamp, sanitizeSavedJourneys } from "../storage";

describe("storage sanitization", () => {
  it("validates ISO timestamps strictly", () => {
    expect(isValidIsoTimestamp("2026-12-23T12:00:00.000Z")).toBe(true);
    expect(isValidIsoTimestamp("not-a-date")).toBe(false);
    expect(isValidIsoTimestamp("")).toBe(false);
    expect(isValidIsoTimestamp(null)).toBe(false);
  });

  it("drops corrupt journeys and invalid legs while preserving valid trips", () => {
    const result = sanitizeSavedJourneys([
      null,
      { id: "broken-no-legs" },
      {
        id: "j-1",
        travelerName: "Alex",
        legs: [
          {
            id: "bad-leg",
            flightNumber: "BA117",
            originIata: "LHR",
            destinationIata: "JFK",
            scheduledDepartureUtc: "invalid",
            scheduledArrivalUtc: "2026-12-23T16:10:00.000Z",
          },
          {
            id: "good-leg",
            flightNumber: "ba117",
            originIata: "lhr",
            destinationIata: "jfk",
            scheduledDepartureUtc: "2026-12-23T08:30:00.000Z",
            scheduledArrivalUtc: "2026-12-23T16:10:00.000Z",
            status: "bogus_status",
            delayMinutes: -10,
            livePosition: {
              lat: 999, // invalid coordinate -> dropped
              lon: -20,
            },
          },
        ],
      },
    ]);

    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("j-1");
    expect(result[0].legs).toHaveLength(1);
    expect(result[0].legs[0].flightNumber).toBe("BA117");
    expect(result[0].legs[0].originIata).toBe("LHR");
    expect(result[0].legs[0].status).toBe("scheduled");
    expect(result[0].legs[0].delayMinutes).toBe(0);
    expect(result[0].legs[0].livePosition).toBeUndefined();
  });

  it("returns empty array for non-array input", () => {
    expect(sanitizeSavedJourneys(undefined)).toEqual([]);
    expect(sanitizeSavedJourneys({})).toEqual([]);
    expect(sanitizeSavedJourneys("corrupt")).toEqual([]);
  });

  it("ignores legacy separateTickets field cleanly", () => {
    const baseLeg = {
      id: "l-1",
      flightNumber: "KL1072",
      originIata: "MAN",
      destinationIata: "AMS",
      scheduledDepartureUtc: "2026-12-24T06:00:00.000Z",
      scheduledArrivalUtc: "2026-12-24T07:20:00.000Z",
    };
    const [journey] = sanitizeSavedJourneys([
      { id: "j-legacy", separateTickets: true, legs: [baseLeg] },
    ]);
    expect(journey.id).toBe("j-legacy");
    expect("separateTickets" in journey).toBe(false);
  });

  it("normalizes valid manualRegistration and drops invalid values", () => {
    const base = {
      flightNumber: "KL1072",
      originIata: "MAN",
      destinationIata: "AMS",
      scheduledDepartureUtc: "2026-12-24T06:00:00.000Z",
      scheduledArrivalUtc: "2026-12-24T07:20:00.000Z",
    };
    const [journey] = sanitizeSavedJourneys([
      {
        id: "j-reg",
        legs: [
          { ...base, id: "l-valid", manualRegistration: " ph-exa " },
          { ...base, id: "l-invalid", manualRegistration: "bad tail!!" },
          { ...base, id: "l-na", manualRegistration: "N/A" },
        ],
      },
    ]);
    expect(journey.legs[0].manualRegistration).toBe("PH-EXA");
    expect(journey.legs[1].manualRegistration).toBeUndefined();
    expect(journey.legs[2].manualRegistration).toBeUndefined();
  });

  it("normalizes arrivalBaggage and drops empty placeholders", () => {
    const base = {
      flightNumber: "BT342",
      originIata: "AMS",
      destinationIata: "PLQ",
      scheduledDepartureUtc: "2026-12-24T09:20:00.000Z",
      scheduledArrivalUtc: "2026-12-24T11:45:00.000Z",
    };
    const [journey] = sanitizeSavedJourneys([
      {
        id: "j-bag",
        legs: [
          { ...base, id: "b-valid", arrivalBaggage: "belt 4" },
          { ...base, id: "b-tbd", arrivalBaggage: "TBD" },
          { ...base, id: "b-bad", arrivalBaggage: "invalid$$$" },
        ],
      },
    ]);
    expect(journey.legs[0].arrivalBaggage).toBe("4");
    expect(journey.legs[1].arrivalBaggage).toBeUndefined();
    expect(journey.legs[2].arrivalBaggage).toBeUndefined();
  });

  it("preserves aerodatabox dataSource and livePosition source", () => {
    const [journey] = sanitizeSavedJourneys([
      {
        id: "j-adb",
        legs: [
          {
            id: "adb-1",
            flightNumber: "KL1072",
            originIata: "MAN",
            destinationIata: "AMS",
            scheduledDepartureUtc: "2026-12-26T10:30:00.000Z",
            scheduledArrivalUtc: "2026-12-26T12:00:00.000Z",
            dataSource: "aerodatabox",
            livePosition: {
              lat: 52.8,
              lon: 2.1,
              altitudeFt: 35000,
              groundSpeedKts: 446,
              headingDeg: 108,
              verticalRateFpm: 0,
              updatedAtUtc: "2026-12-26T11:14:30.000Z",
              source: "aerodatabox",
            },
          },
        ],
      },
    ]);

    expect(journey.legs[0].dataSource).toBe("aerodatabox");
    expect(journey.legs[0].livePosition?.source).toBe("aerodatabox");
  });
});
