import { getAirportByIata } from "airport-data-js/lite";
import { getAirport } from "./airports";
import type { Airport } from "./types";

const IATA_CODE_PATTERN = /^[A-Z]{3}$/;

let regionDisplayNames: Intl.DisplayNames | null = null;
function resolveCountryName(countryCode: string): string {
  const upper = countryCode.trim().toUpperCase();
  if (!upper) return "Unknown";
  try {
    if (!regionDisplayNames) {
      regionDisplayNames = new Intl.DisplayNames(["en"], { type: "region" });
    }
    return regionDisplayNames.of(upper) ?? upper;
  } catch {
    return upper;
  }
}

/**
 * Resolve any global IATA airport code (~10,200 commercial airports via
 * airport-data-js/lite), overlaying curated hub MCT & transfer metadata.
 * Server-side only to keep the browser bundle lean.
 */
export async function lookupAirportServer(rawIata: string): Promise<Airport | null> {
  const iata = rawIata.trim().toUpperCase();
  if (!IATA_CODE_PATTERN.test(iata)) {
    return null;
  }

  const curated = getAirport(iata);

  try {
    const matches = await getAirportByIata(iata);
    const match = Array.isArray(matches) ? matches[0] : undefined;
    if (!match) {
      return curated ?? null;
    }

    const lat = Number(match.latitude);
    const lon = Number(match.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      return curated ?? null;
    }

    const countryCode = match.country_code?.trim().toUpperCase() || curated?.countryCode;
    const timezone = match.time?.trim() || curated?.timezone;

    if (curated) {
      return {
        ...curated,
        countryCode: curated.countryCode ?? countryCode,
        timezone: curated.timezone ?? timezone,
        icao: curated.icao || match.icao?.trim().toUpperCase() || "",
      };
    }

    return {
      iata,
      icao: match.icao?.trim().toUpperCase() || "",
      name: match.airport?.trim() || `${iata} Airport`,
      city: match.city?.trim() || iata,
      country: countryCode ? resolveCountryName(countryCode) : "Unknown",
      countryCode,
      timezone,
      lat,
      lon,
      elevationFt:
        typeof match.elevation_ft === "number" && Number.isFinite(match.elevation_ft)
          ? Math.round(match.elevation_ft)
          : 0,
      defaultMctMinutes: 60,
      terminalChangeExtraMinutes: 25,
      internationalExtraMinutes: 25,
      transferNote: "Check airport signage for terminal transfer",
    };
  } catch {
    // airport-data-js throws when an IATA code is not in its dataset
    return curated ?? null;
  }
}

export async function lookupAirportsServer(
  rawCodes: string[]
): Promise<Record<string, Airport>> {
  const unique = Array.from(
    new Set(
      rawCodes
        .map((c) => c.trim().toUpperCase())
        .filter((c) => IATA_CODE_PATTERN.test(c))
    )
  ).slice(0, 20);

  const entries = await Promise.all(
    unique.map(async (code) => [code, await lookupAirportServer(code)] as const)
  );

  const result: Record<string, Airport> = {};
  for (const [code, airport] of entries) {
    if (airport) {
      result[code] = airport;
    }
  }
  return result;
}
