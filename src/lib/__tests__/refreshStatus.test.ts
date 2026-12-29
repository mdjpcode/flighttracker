import { describe, expect, it } from "vitest";
import {
  getJourneyRefreshStatus,
  STALE_REFRESH_THRESHOLD_MS,
} from "../refreshStatus";

describe("getJourneyRefreshStatus", () => {
  const baseNow = new Date("2026-12-24T12:00:00.000Z").getTime();

  it("handles empty and manual-only journeys without stale warning", () => {
    expect(getJourneyRefreshStatus([], baseNow)).toMatchObject({
      isStale: false,
      isManualOnly: false,
      label: "No flights",
    });

    expect(
      getJourneyRefreshStatus([{ dataSource: undefined, lastUpdatedUtc: undefined }], baseNow)
    ).toMatchObject({
      isStale: false,
      isManualOnly: true,
      label: "Manual times",
    });
  });

  it("flags live-synced legs without timestamps as stale", () => {
    expect(
      getJourneyRefreshStatus([{ dataSource: "aviationstack" }], baseNow)
    ).toMatchObject({
      isStale: true,
      isManualOnly: false,
      label: "Not updated yet",
    });
  });

  it("formats fresh labels and flips stale at exactly 20 minutes", () => {
    const justNow = new Date(baseNow - 20_000).toISOString();
    expect(getJourneyRefreshStatus([{ lastUpdatedUtc: justNow }], baseNow)).toMatchObject({
      isStale: false,
      ageMinutes: 0,
      label: "Updated just now",
    });

    const nineteenMin = new Date(baseNow - (STALE_REFRESH_THRESHOLD_MS - 1_000)).toISOString();
    expect(
      getJourneyRefreshStatus([{ lastUpdatedUtc: nineteenMin }], baseNow)
    ).toMatchObject({
      isStale: false,
      ageMinutes: 19,
      label: "Updated 19m ago",
    });

    const exactTwenty = new Date(baseNow - STALE_REFRESH_THRESHOLD_MS).toISOString();
    expect(
      getJourneyRefreshStatus([{ lastUpdatedUtc: exactTwenty }], baseNow)
    ).toMatchObject({
      isStale: true,
      ageMinutes: 20,
      label: "Updated 20m ago",
    });

    const twoHours = new Date(baseNow - 120 * 60_000).toISOString();
    expect(
      getJourneyRefreshStatus([{ lastUpdatedUtc: twoHours }], baseNow)
    ).toMatchObject({
      isStale: true,
      ageMinutes: 120,
      label: "Updated 2h ago",
    });

    const oneHourFifteen = new Date(baseNow - 75 * 60_000).toISOString();
    expect(
      getJourneyRefreshStatus([{ lastUpdatedUtc: oneHourFifteen }], baseNow)
    ).toMatchObject({
      isStale: true,
      ageMinutes: 75,
      label: "Updated 1h 15m ago",
    });
  });

  it("uses the oldest valid leg timestamp so partial refresh failures stay visible", () => {
    const fresh = new Date(baseNow - 2 * 60_000).toISOString();
    const stale = new Date(baseNow - 27 * 60_000).toISOString();
    const status = getJourneyRefreshStatus(
      [
        { dataSource: "aviationstack", lastUpdatedUtc: fresh },
        { dataSource: "aviationstack", lastUpdatedUtc: stale },
      ],
      baseNow
    );
    expect(status.isStale).toBe(true);
    expect(status.ageMinutes).toBe(27);
    expect(status.lastUpdatedUtc).toBe(stale);
  });

  it("clamps future timestamps gracefully to just now", () => {
    const future = new Date(baseNow + 5 * 60_000).toISOString();
    expect(
      getJourneyRefreshStatus([{ lastUpdatedUtc: future }], baseNow)
    ).toMatchObject({
      isStale: false,
      ageMinutes: 0,
      label: "Updated just now",
    });
  });
});

describe("past trip refresh", () => {
  const saved = {
    scheduledArrivalUtc: "2026-12-26T13:00:00Z",
    lastUpdatedUtc: "2026-12-26T12:00:00Z",
    dataSource: "aviationstack" as const,
  };
  const now = Date.parse("2026-12-29T09:00:00Z");

  it("shows the saved Dec 26 trip without a stale refresh prompt on Dec 29", () => {
    expect(getJourneyRefreshStatus([saved, saved], now)).toMatchObject({
      label: "Past trip", isPast: true, isStale: false,
    });
  });

  it("allows a final refresh until 24 hours after a delayed arrival", () => {
    const delayed = { ...saved, estimatedArrivalUtc: "2026-12-27T01:00:00Z" };
    const cutoff = Date.parse("2026-12-28T01:00:00Z");
    expect(getJourneyRefreshStatus([delayed], cutoff - 1).isStale).toBe(true);
    expect(getJourneyRefreshStatus([delayed], cutoff).isPast).toBe(true);
  });

  it("uses only the remaining flight to determine freshness", () => {
    const next = {
      ...saved,
      scheduledArrivalUtc: "2026-12-29T11:00:00Z",
      lastUpdatedUtc: "2026-12-29T08:58:00Z",
    };
    expect(getJourneyRefreshStatus([saved, next], now)).toMatchObject({
      label: "Updated 2m ago", isStale: false,
    });
  });
});
