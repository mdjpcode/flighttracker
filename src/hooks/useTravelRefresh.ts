import { useEffect } from "react";
import type { Journey } from "@/lib/types";

// Only poll a visible live trip around the travel window to conserve provider quota.
export function useTravelRefresh(journey: Journey | null, paused: boolean, refresh: () => Promise<void>) {
  useEffect(() => {
    if (paused || !journey || !journey.legs.every(leg => leg.dataSource)) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      const travelling = journey.legs.some(leg =>
        ["scheduled", "boarding", "delayed", "in_flight"].includes(leg.status) &&
        now >= Date.parse(leg.scheduledDepartureUtc) - 2 * 3600000 &&
        now <= Date.parse(leg.estimatedArrivalUtc ?? leg.scheduledArrivalUtc) + 2 * 3600000
      );
      if (travelling) void refresh();
    }, 10 * 60_000);
    return () => clearInterval(timer);
  }, [journey, paused, refresh]);
}
