import { fetchWithTimeout, sanitizeErrorMessage } from "./http";
import type { AirportDisruption } from "./types";

const CACHE_TTL_MS = 2 * 60_000; // FAA NAS updates ~1/min
const FAA_XML_URL = "https://nasstatus.faa.gov/api/airport-status-information";

interface NasSnapshot {
  updatedAt: string;
  updatedMs: number;
  events: AirportDisruption[];
  fetchedAt: number;
}

let cachedSnapshot: NasSnapshot | null = null;

export function resetFaaNasCache(): void {
  cachedSnapshot = null;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

function extractTag(xml: string, tag: string): string | undefined {
  const match = xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "i"));
  return match ? decodeXmlEntities(match[1].trim()) : undefined;
}

function extractAllBlocks(xml: string, tag: string): string[] {
  const blocks: string[] = [];
  const regex = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "gi");
  let match: RegExpExecArray | null;
  while ((match = regex.exec(xml)) !== null) {
    blocks.push(match[1]);
  }
  return blocks;
}

export function parseFaaDurationMinutes(text?: string): number | undefined {
  if (!text) return undefined;
  const hMatch = text.match(/(\d+)\s*hours?/i);
  const mMatch = text.match(/(\d+)\s*minutes?/i);
  if (!hMatch && !mMatch) return undefined;
  const hours = hMatch ? Number(hMatch[1]) : 0;
  const mins = mMatch ? Number(mMatch[1]) : 0;
  return hours * 60 + mins;
}

function isClosureCurrentlyActive(
  notam: string,
  nowMs: number
): { active: boolean; partialRestriction: boolean } {
  const upper = notam.toUpperCase();
  const partialRestriction = upper.includes("CLSD TO ") || upper.includes("EXC ");

  const rangeMatch = upper.match(/(\d{10})-(\d{10}|PERM)/);
  if (!rangeMatch) {
    return { active: true, partialRestriction };
  }

  const parseYyMmDdHhMm = (token: string): number => {
    const year = 2000 + Number(token.slice(0, 2));
    const month = Number(token.slice(2, 4)) - 1;
    const day = Number(token.slice(4, 6));
    const hour = Number(token.slice(6, 8));
    const minute = Number(token.slice(8, 10));
    return Date.UTC(year, month, day, hour, minute);
  };

  const startMs = parseYyMmDdHhMm(rangeMatch[1]);
  const endMs = rangeMatch[2] === "PERM" ? Number.POSITIVE_INFINITY : parseYyMmDdHhMm(rangeMatch[2]);
  if (nowMs < startMs || nowMs >= endMs) {
    return { active: false, partialRestriction };
  }

  const dailyMatch = upper.match(/\bDLY\s+(\d{4})-(\d{4})\b/);
  if (dailyMatch) {
    const startHhMm = Number(dailyMatch[1]);
    const endHhMm = Number(dailyMatch[2]);
    const now = new Date(nowMs);
    const nowHhMm = now.getUTCHours() * 100 + now.getUTCMinutes();
    const inWindow =
      startHhMm < endHhMm
        ? nowHhMm >= startHhMm && nowHhMm < endHhMm
        : nowHhMm >= startHhMm || nowHhMm < endHhMm;
    return { active: inWindow, partialRestriction };
  }

  return { active: true, partialRestriction };
}

/**
 * Parse FAA NAS Status documented XML feed (`/api/airport-status-information`).
 * Handles repeating `Delay_type` blocks, English duration strings, and partial/daily NOTAM closures.
 */
export function parseFaaNasXml(
  xml: string,
  nowMs: number = Date.now()
): { updatedAt: string; updatedMs: number; events: AirportDisruption[] } | null {
  if (!xml.includes("<AIRPORT_STATUS_INFORMATION")) {
    return null;
  }

  const updateRaw = extractTag(xml, "Update_Time");
  const parsedUpdateMs = updateRaw ? Date.parse(updateRaw) : Number.NaN;
  const updatedMs = Number.isFinite(parsedUpdateMs) ? parsedUpdateMs : nowMs;
  const updatedAt = new Date(updatedMs).toISOString();

  const events: AirportDisruption[] = [];
  const delayBlocks = extractAllBlocks(xml, "Delay_type");

  for (const block of delayBlocks) {
    const typeName = (extractTag(block, "Name") ?? "").toLowerCase();

    if (typeName.includes("ground stop")) {
      for (const prog of extractAllBlocks(block, "Program")) {
        const airport = (extractTag(prog, "ARPT") ?? "").toUpperCase();
        if (!/^[A-Z0-9]{3}$/.test(airport)) continue;
        const reason = extractTag(prog, "Reason") ?? "Ground Stop";
        const endTimeText = extractTag(prog, "End_Time");
        events.push({
          airport,
          type: "ground_stop",
          headline: `FAA Ground Stop · ${airport}`,
          reason,
          endTimeText,
          active: true,
          updatedAt,
        });
      }
    } else if (typeName.includes("ground delay")) {
      for (const gd of extractAllBlocks(block, "Ground_Delay")) {
        const airport = (extractTag(gd, "ARPT") ?? "").toUpperCase();
        if (!/^[A-Z0-9]{3}$/.test(airport)) continue;
        const reason = extractTag(gd, "Reason") ?? "Ground Delay Program";
        const avgText = extractTag(gd, "Avg");
        const maxText = extractTag(gd, "Max");
        const avgDelayMinutes = parseFaaDurationMinutes(avgText);
        const maxDelayMinutes = parseFaaDurationMinutes(maxText);
        events.push({
          airport,
          type: "ground_delay",
          headline: `FAA Ground Delay · ${airport}`,
          reason,
          avgDelayMinutes,
          maxDelayMinutes,
          active: true,
          updatedAt,
        });
      }
    } else if (typeName.includes("closure")) {
      for (const ap of extractAllBlocks(block, "Airport")) {
        const airport = (extractTag(ap, "ARPT") ?? "").toUpperCase();
        if (!/^[A-Z0-9]{3}$/.test(airport)) continue;
        const reason = extractTag(ap, "Reason") ?? "Airport Closure NOTAM";
        const { active, partialRestriction } = isClosureCurrentlyActive(reason, nowMs);
        events.push({
          airport,
          type: "closure",
          headline: partialRestriction
            ? `FAA Restriction NOTAM · ${airport}`
            : `FAA Airport Closure · ${airport}`,
          reason,
          active,
          partialRestriction,
          updatedAt,
        });
      }
    }
  }

  return { updatedAt, updatedMs, events };
}

export async function fetchFaaDisruptions(
  airportCodes: string[]
): Promise<{ disruptions: AirportDisruption[]; updatedAt: string | null; warning?: string }> {
  const wanted = new Set(
    airportCodes
      .map((c) => c.trim().toUpperCase())
      .filter((c) => /^[A-Z0-9]{3}$/.test(c))
  );

  if (wanted.size === 0) {
    return { disruptions: [], updatedAt: null };
  }

  const nowMs = Date.now();
  if (cachedSnapshot && nowMs - cachedSnapshot.fetchedAt < CACHE_TTL_MS) {
    return {
      disruptions: cachedSnapshot.events.filter((e) => wanted.has(e.airport) && e.active),
      updatedAt: cachedSnapshot.updatedAt,
    };
  }

  try {
    const res = await fetchWithTimeout(
      FAA_XML_URL,
      {
        headers: { "User-Agent": "AeroFlight3D/1.0" },
        cache: "no-store",
      },
      6000
    );

    if (!res.ok) {
      throw new Error(`FAA NAS Status returned HTTP ${res.status}`);
    }

    const xml = await res.text();
    const parsed = parseFaaNasXml(xml, nowMs);
    if (!parsed) {
      throw new Error("FAA NAS Status returned unexpected non-XML payload.");
    }

    // Keep the newest snapshot if FAA occasionally serves a slightly older Update_Time
    if (!cachedSnapshot || parsed.updatedMs >= cachedSnapshot.updatedMs) {
      cachedSnapshot = {
        ...parsed,
        fetchedAt: nowMs,
      };
    }

    return {
      disruptions: cachedSnapshot.events.filter((e) => wanted.has(e.airport) && e.active),
      updatedAt: cachedSnapshot.updatedAt,
    };
  } catch (error) {
    const msg = sanitizeErrorMessage(
      error instanceof Error ? error.message : "Unknown FAA NAS error"
    );
    if (cachedSnapshot) {
      return {
        disruptions: cachedSnapshot.events.filter((e) => wanted.has(e.airport) && e.active),
        updatedAt: cachedSnapshot.updatedAt,
        warning: `FAA NAS feed refresh failed (${msg}); showing cached snapshot.`,
      };
    }
    return {
      disruptions: [],
      updatedAt: null,
      warning: `FAA NAS Status unavailable (${msg}).`,
    };
  }
}
