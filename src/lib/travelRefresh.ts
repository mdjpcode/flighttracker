import type { ComputedLeg } from "./types";

const MINUTE = 60_000;
type TravelLeg = Pick<ComputedLeg,
  "status" | "pendingLiveLookup" | "dataSource" | "scheduledDepartureUtc" | "estimatedDepartureUtc" |
  "estimatedArrivalUtc" | "lastUpdatedUtc"
>;

// Keep checking a delayed flight, even if the original arrival time has passed.
export function travelIntervalMs(leg: TravelLeg, now: number): number | null {
  if ((!leg.dataSource && !leg.pendingLiveLookup) || !["scheduled", "boarding", "delayed", "in_flight"].includes(leg.status)) {
    return null;
  }
  const scheduled = Date.parse(leg.scheduledDepartureUtc);
  const departure = Date.parse(leg.estimatedDepartureUtc);
  const arrival = Date.parse(leg.estimatedArrivalUtc);
  if (![scheduled, departure, arrival].every(Number.isFinite)) return null;
  if (now < Math.min(scheduled, departure) - 120 * MINUTE || now > arrival + 120 * MINUTE) {
    return null;
  }

  const nearDeparture = leg.status !== "in_flight" && now >= departure - 60 * MINUTE;
  const nearArrival = now >= arrival - 45 * MINUTE;
  return (leg.status === "boarding" || nearDeparture || nearArrival ? 10 : 20) * MINUTE;
}

export function isUpdateDue(leg: TravelLeg, now: number, lastAttempt?: number): boolean {
  const interval = travelIntervalMs(leg, now);
  if (interval === null) return false;
  // Limit retries even when a failed or cached response leaves lastUpdatedUtc unchanged.
  if (lastAttempt !== undefined && now - lastAttempt < 5 * MINUTE) return false;
  const updated = Date.parse(leg.lastUpdatedUtc ?? "");
  return !Number.isFinite(updated) || updated > now || now - updated >= interval;
}

// A later connection or already-landed flight shouldn't prompt a manual refresh
// while the live legs are up to date.
export function trackedLegs<T extends TravelLeg>(legs: T[], now: number): T[] {
  const active = legs.filter((leg) => travelIntervalMs(leg, now) !== null);
  return active.length ? active : legs;
}
