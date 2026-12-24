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
        { dataSource: "airlabs", lastUpdatedUtc: stale },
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
