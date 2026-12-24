import { resolveAirport } from "./airports";
import type { ComputedLeg, ConnectionAssessment } from "./types";

export interface ClockEntry {
  label: string;
  timeZone: string;
  title: string;
}

export function formatClock(now: Date, timeZone: string): string {
  try {
    return now.toLocaleTimeString("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone,
    });
  } catch {
    return now.toLocaleTimeString("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "UTC",
    });
  }
}

/**
 * Build header clock entries in display order: UK, each unique transfer
 * airport (by IATA code) whose timezone can be resolved, then LT.
 */
export function getHeaderClocks(
  legs: ComputedLeg[],
  connections: ConnectionAssessment[]
): ClockEntry[] {
  const uk: ClockEntry = {
    label: "UK",
    timeZone: "Europe/London",
    title: "United Kingdom (Europe/London)",
  };
  const lt: ClockEntry = {
    label: "LT",
    timeZone: "Europe/Vilnius",
    title: "Lithuania (Europe/Vilnius)",
  };

  const transferClocks: ClockEntry[] = [];
  const seenLabels = new Set<string>();
  const legById = new Map(legs.map((leg) => [leg.id, leg]));

  const addAirportClock = (
    iata: string,
    timeZone: string | undefined,
    city?: string
  ) => {
    const code = iata.trim().toUpperCase();
    const tz = timeZone?.trim();
    if (!code || !tz || seenLabels.has(code)) return;
    seenLabels.add(code);
    transferClocks.push({
      label: code,
      timeZone: tz,
      title: city ? `${city} (${tz})` : `${code} (${tz})`,
    });
  };

  for (const conn of connections) {
    const inbound = legById.get(conn.fromLegId);
    const outbound = legById.get(conn.toLegId);
    const fromAirport =
      resolveAirport(conn.airportIata, inbound) ??
      (!conn.airportChange
        ? resolveAirport(conn.airportIata, outbound)
        : undefined);
    const fromTz =
      inbound?.destinationTimezone?.trim() ||
      fromAirport?.timezone?.trim() ||
      (!conn.airportChange ? outbound?.originTimezone?.trim() : undefined);

    addAirportClock(conn.airportIata, fromTz, fromAirport?.city);

    if (conn.airportChange && conn.toAirportIata) {
      const toAirport = resolveAirport(conn.toAirportIata, outbound);
      const toTz =
        outbound?.originTimezone?.trim() || toAirport?.timezone?.trim();
      if (toTz && toTz !== fromTz) {
        addAirportClock(conn.toAirportIata, toTz, toAirport?.city);
      }
    }
  }

  return [uk, ...transferClocks, lt];
}
