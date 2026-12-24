import type { FlightCategory } from "./types";

const KTS_TO_MPH = 1.15078;

export function ktsToMph(kts: number | null): number | null {
  if (kts === null || !Number.isFinite(kts)) return null;
  return Math.round(kts * KTS_TO_MPH);
}

export function normalizeFlightCategory(raw?: string): FlightCategory {
  if (raw === "VFR" || raw === "MVFR" || raw === "IFR" || raw === "LIFR") {
    return raw;
  }
  return "VFR";
}

/**
 * Translate raw NOAA METAR weather codes (e.g. "-RA BR", "+SN", "TSRA", "BKN")
 * into friendly plain-English descriptions for travellers.
 */
export function describePlainWeather(wxString?: string, cover?: string): string {
  const rawWx = wxString?.trim().toUpperCase();
  if (rawWx) {
    const tokens = rawWx.split(/\s+/);
    const descriptions: string[] = [];

    for (const token of tokens) {
      let intensity = "";
      let rest = token;
      if (rest.startsWith("-")) {
        intensity = "Light ";
        rest = rest.slice(1);
      } else if (rest.startsWith("+")) {
        intensity = "Heavy ";
        rest = rest.slice(1);
      } else if (rest.startsWith("VC")) {
        rest = rest.slice(2);
      }

      if (rest.includes("TS")) {
        descriptions.push(
          rest.includes("RA") ? `${intensity}Thunderstorms` : "Thunderstorms"
        );
      } else if (rest.includes("FZRA") || rest.includes("FZDZ")) {
        descriptions.push("Freezing Rain");
      } else if (rest.includes("FZFG")) {
        descriptions.push("Freezing Fog");
      } else if (rest.includes("SN")) {
        descriptions.push(rest.includes("SH") ? `${intensity}Snow Showers` : `${intensity}Snow`);
      } else if (rest.includes("GR") || rest.includes("GS") || rest.includes("PL")) {
        descriptions.push("Hail / Sleet");
      } else if (rest.includes("RA")) {
        descriptions.push(rest.includes("SH") ? `${intensity}Rain Showers` : `${intensity}Rain`);
      } else if (rest.includes("DZ")) {
        descriptions.push(`${intensity}Drizzle`);
      } else if (rest.includes("FG")) {
        descriptions.push("Fog");
      } else if (rest.includes("BR")) {
        descriptions.push("Mist");
      } else if (rest.includes("HZ")) {
        descriptions.push("Haze");
      }
    }

    if (descriptions.length > 0) {
      return Array.from(new Set(descriptions)).slice(0, 2).join(", ");
    }
  }

  const coverMap: Record<string, string> = {
    CLR: "Clear",
    SKC: "Clear",
    CAVOK: "Clear",
    FEW: "Mostly Clear",
    SCT: "Partly Cloudy",
    BKN: "Cloudy",
    OVC: "Overcast",
  };
  if (cover && coverMap[cover.toUpperCase()]) {
    return coverMap[cover.toUpperCase()];
  }
  return "Dry";
}

export function buildWeatherWarning(
  flightCategory: FlightCategory,
  condition: string,
  windSpeedMph: number | null,
  windGustMph: number | null
): { isPoorWeather: boolean; weatherWarning?: string } {
  const lower = condition.toLowerCase();
  if (lower.includes("thunderstorm")) {
    return { isPoorWeather: true, weatherWarning: "Thunderstorms may slow departures" };
  }
  if (lower.includes("freezing")) {
    return { isPoorWeather: true, weatherWarning: "Ice/de-icing delays possible" };
  }
  if (lower.includes("fog") || flightCategory === "LIFR") {
    return { isPoorWeather: true, weatherWarning: "Low visibility may delay flights" };
  }
  if (lower.includes("snow") || lower.includes("hail") || lower.includes("sleet")) {
    return { isPoorWeather: true, weatherWarning: "Winter weather delays possible" };
  }
  if ((windGustMph ?? 0) >= 35 || (windSpeedMph ?? 0) >= 28) {
    return { isPoorWeather: true, weatherWarning: "Strong winds at airport" };
  }
  if (flightCategory === "IFR") {
    return { isPoorWeather: true, weatherWarning: "Low cloud / rain" };
  }
  return { isPoorWeather: false };
}

/**
 * Palanga Airport (PLQ / EYPA, serving Klaipėda) Runway 01/19 magnetic/true heading
 * from Lithuanian AIP / SkyVector (007° / 187°).
 */
export const PLQ_RUNWAY_HEADING_DEG = 7;

export type WindSeverity = "calm" | "breezy" | "strong" | "severe";

export interface PalangaWindAssessment {
  severity: WindSeverity;
  headline: string;
  detail: string;
  directionLabel: string;
  crosswindMph: number | null;
  crosswindKts: number | null;
  gustCrosswindMph: number | null;
  gustCrosswindKts: number | null;
  isOnshoreCrosswind: boolean;
}

const COMPASS_LABELS = [
  "North",
  "North-East",
  "East",
  "South-East",
  "South",
  "South-West",
  "West",
  "North-West",
];

function windDirectionText(deg: number | null): string {
  if (deg === null || !Number.isFinite(deg)) return "Variable";
  const normalized = ((deg % 360) + 360) % 360;
  const idx = Math.round(normalized / 45) % 8;
  return `${COMPASS_LABELS[idx]} (${Math.round(normalized)}°)`;
}

function computeCrosswind(speed: number | null, dirDeg: number | null): number | null {
  if (speed === null || !Number.isFinite(speed)) return null;
  if (speed <= 0) return 0;
  if (dirDeg === null || !Number.isFinite(dirDeg)) return null;
  const diffRad = ((dirDeg - PLQ_RUNWAY_HEADING_DEG) * Math.PI) / 180;
  return Math.round(Math.abs(speed * Math.sin(diffRad)));
}

/**
 * Evaluate live wind & Baltic Sea crosswind risk for Klaipėda / Palanga (PLQ / EYPA).
 * Note: actual landing limits depend on aircraft type and airline policy.
 */
export function assessPalangaWind(input: {
  windDirDeg: number | null;
  windSpeedKts: number | null;
  windGustKts: number | null;
}): PalangaWindAssessment {
  const windMph = ktsToMph(input.windSpeedKts);
  const gustMph = ktsToMph(input.windGustKts);
  const crosswindKts = computeCrosswind(input.windSpeedKts, input.windDirDeg);
  const crosswindMph = ktsToMph(crosswindKts);
  const gustCrosswindKts = computeCrosswind(input.windGustKts, input.windDirDeg);
  const gustCrosswindMph = ktsToMph(gustCrosswindKts);

  const normalizedDir =
    input.windDirDeg !== null && Number.isFinite(input.windDirDeg)
      ? ((input.windDirDeg % 360) + 360) % 360
      : null;
  const isOnshoreCrosswind =
    normalizedDir !== null && normalizedDir >= 225 && normalizedDir <= 315;

  const peakWind = Math.max(windMph ?? 0, gustMph ?? 0);
  const peakCrosswind = Math.max(crosswindMph ?? 0, gustCrosswindMph ?? 0);

  let severity: WindSeverity = "calm";
  let headline = "Good wind conditions";
  let detail = "Light winds at Palanga / Klaipėda — wind delays unlikely.";

  if (peakWind >= 40 || (windMph ?? 0) >= 35 || peakCrosswind >= 28) {
    severity = "severe";
    headline = "Severe wind / crosswind warning";
    detail =
      "High winds across Palanga / Klaipėda runway 01/19 — delays, go-arounds, or diversions are possible.";
  } else if (peakWind >= 30 || (windMph ?? 0) >= 25 || peakCrosswind >= 20) {
    severity = "strong";
    headline = "Strong wind — delays possible";
    detail = isOnshoreCrosswind
      ? "Strong westerly crosswind off the Baltic Sea across runway 01/19 — keep an eye on arrivals."
      : "Strong gusts at Palanga / Klaipėda — arrivals may face delays.";
  } else if (peakWind >= 20 || (windMph ?? 0) >= 15 || peakCrosswind >= 12) {
    severity = "breezy";
    headline = "Breezy — worth watching";
    detail = isOnshoreCrosswind
      ? "Westerly crosswind off the Baltic Sea across runway 01/19."
      : "Moderate breeze reported at Palanga / Klaipėda.";
  }

  return {
    severity,
    headline,
    detail,
    directionLabel: windDirectionText(input.windDirDeg),
    crosswindMph,
    crosswindKts,
    gustCrosswindMph,
    gustCrosswindKts,
    isOnshoreCrosswind,
  };
}
