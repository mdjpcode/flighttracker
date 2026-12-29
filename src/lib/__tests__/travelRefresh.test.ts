import { describe, expect, it } from "vitest";
import { isUpdateDue, travelIntervalMs, trackedLegs } from "../travelRefresh";

const minute = 60_000;
const departure = Date.parse("2026-12-26T10:00:00Z");
const leg = {
  scheduledDepartureUtc: new Date(departure).toISOString(),
  estimatedDepartureUtc: new Date(departure).toISOString(),
  estimatedArrivalUtc: new Date(departure + 120 * minute).toISOString(),
  status: "scheduled",
  dataSource: "airlabs",
} as const;

describe("travel polling", () => {
  it("refreshes only live legs inside their own window, including mixed trips", () => {
    expect(isUpdateDue(leg, departure - 120 * minute - 1)).toBe(false);
    expect(isUpdateDue(leg, departure - 120 * minute)).toBe(true);
    expect(isUpdateDue(leg, departure + 240 * minute + 1)).toBe(false);
    expect(isUpdateDue({ ...leg, dataSource: undefined }, departure)).toBe(false);
    for (const status of ["landed", "cancelled", "diverted"] as const) {
      expect(isUpdateDue({ ...leg, status }, departure)).toBe(false);
    }
  });

  it("bases freshness on current flights and retains the archive when none are active", () => {
    const landed = { ...leg, status: "landed" } as const;
    expect(trackedLegs([landed, leg], departure)).toEqual([leg]);
    expect(trackedLegs([landed], departure)).toEqual([landed]);
  });

  it("only retries manual tickets with consent and in the travel window", () => {
    const ticket = { ...leg, dataSource: undefined, pendingLiveLookup: true };
    expect(isUpdateDue(ticket, departure - 121 * minute)).toBe(false);
    expect(isUpdateDue(ticket, departure - 120 * minute)).toBe(true);
    expect(isUpdateDue({ ...ticket, pendingLiveLookup: false }, departure)).toBe(false);
  });

  it("increases frequency at departure and ahead of arrival", () => {
    expect(travelIntervalMs(leg, departure - 90 * minute)).toBe(20 * minute);
    expect(travelIntervalMs(leg, departure - 60 * minute)).toBe(10 * minute);
    const airborne = { ...leg, status: "in_flight" } as const;
    expect(travelIntervalMs(airborne, departure + 30 * minute)).toBe(20 * minute);
    expect(travelIntervalMs(airborne, departure + 75 * minute)).toBe(10 * minute);
  });

  it("uses the saved update time on resume and throttles failed attempts", () => {
    const saved = { ...leg, lastUpdatedUtc: new Date(departure).toISOString() };
    expect(isUpdateDue(saved, departure + 9 * minute)).toBe(false);
    expect(isUpdateDue(saved, departure + 10 * minute)).toBe(true);
    expect(isUpdateDue(leg, departure, departure - minute)).toBe(false);
    expect(isUpdateDue(leg, departure, departure - 5 * minute)).toBe(true);
  });
});
