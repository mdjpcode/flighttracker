import type { FlightLeg } from "./types";

export const STALE_REFRESH_THRESHOLD_MS = 20 * 60_000;

type Arrival = Partial<Pick<FlightLeg, "scheduledArrivalUtc" | "estimatedArrivalUtc">>;

// Allow a final sync after arrival, including overnight flights and delays.
export function isPastFlight(leg: Arrival, nowMs: number): boolean {
  const arrival = Math.max(
    Date.parse(leg.scheduledArrivalUtc ?? "") || 0,
    Date.parse(leg.estimatedArrivalUtc ?? "") || 0
  );
  return arrival > 0 && nowMs >= arrival + 24 * 60 * 60_000;
}

export interface RefreshStatusInfo {
  isPast?: boolean;
  lastUpdatedUtc: string | null;
  ageMinutes: number | null;
  isStale: boolean;
  isManualOnly: boolean;
  label: string;
}

function formatAgeLabel(ageMs: number): string {
  if (ageMs < 60_000) return "Updated just now";
  const totalMinutes = Math.floor(ageMs / 60_000);
  if (totalMinutes < 60) return `Updated ${totalMinutes}m ago`;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return mins === 0 ? `Updated ${hours}h ago` : `Updated ${hours}h ${mins}m ago`;
}

/**
 * Derive the journey's freshness from its legs' `lastUpdatedUtc` timestamps.
 * Uses the oldest valid leg timestamp when live-synced so a partially stale
 * trip still flags as needing a refresh after 20 minutes.
 */
export function getJourneyRefreshStatus(
  legs: ReadonlyArray<Arrival & Pick<FlightLeg, "lastUpdatedUtc" | "dataSource">>,
  nowMs: number = Date.now()
): RefreshStatusInfo {
  if (legs.length === 0) {
    return {
      lastUpdatedUtc: null,
      ageMinutes: null,
      isStale: false,
      isManualOnly: false,
      label: "No flights",
    };
  }

  const refreshable = legs.filter((leg) => !isPastFlight(leg, nowMs));
  if (!refreshable.length) {
    return {
      isPast: true,
      lastUpdatedUtc: null,
      ageMinutes: null,
      isStale: false,
      isManualOnly: legs.every((leg) => !leg.dataSource),
      label: "Past trip",
    };
  }

  const hasLiveSource = refreshable.some((leg) => Boolean(leg.dataSource));
  const validMs: number[] = [];

  for (const leg of refreshable) {
    if (!leg.lastUpdatedUtc) continue;
    const ms = new Date(leg.lastUpdatedUtc).getTime();
    if (Number.isFinite(ms)) validMs.push(ms);
  }

  if (validMs.length === 0) {
    if (!hasLiveSource) {
      return {
        lastUpdatedUtc: null,
        ageMinutes: null,
        isStale: false,
        isManualOnly: true,
        label: "Manual times",
      };
    }
    return {
      lastUpdatedUtc: null,
      ageMinutes: null,
      isStale: true,
      isManualOnly: false,
      label: "Not updated yet",
    };
  }

  const oldestMs = Math.min(...validMs);
  const ageMs = Math.max(0, nowMs - oldestMs);
  const isStale = ageMs >= STALE_REFRESH_THRESHOLD_MS;

  return {
    lastUpdatedUtc: new Date(oldestMs).toISOString(),
    ageMinutes: Math.floor(ageMs / 60_000),
    isStale,
    isManualOnly: false,
    label: formatAgeLabel(ageMs),
  };
}
