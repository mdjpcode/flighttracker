import { useEffect, useRef } from "react";
import { isUpdateDue } from "@/lib/travelRefresh";
import type { ComputedLeg } from "@/lib/types";

export function useTravelRefresh(
  legs: ComputedLeg[],
  paused: boolean,
  refresh: (ids: Set<string>) => Promise<void>
) {
  const attempts = useRef(new Map<string, number>());
  useEffect(() => {
    if (paused || !legs.length) return;
    const check = () => {
      if (document.visibilityState !== "visible" || !navigator.onLine) return;
      const now = Date.now();
      const due = legs.filter((leg) => isUpdateDue(leg, now, attempts.current.get(leg.id)));
      if (!due.length) return;
      for (const leg of due) attempts.current.set(leg.id, now);
      void refresh(new Set(due.map((leg) => leg.id)));
    };

    // Recheck locally when returning from airplane mode or a backgrounded tab.
    check();
    const timer = setInterval(check, 60_000);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("pageshow", check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("pageshow", check);
    };
  }, [legs, paused, refresh]);
}
