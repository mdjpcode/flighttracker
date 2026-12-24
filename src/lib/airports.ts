import { greatCircleDistanceNm } from "./flightMath";
import type { Airport, FlightLeg } from "./types";

type AirportSeed = [
  iata: string,
  icao: string,
  name: string,
  city: string,
  country: string,
  countryCode: string,
  timezone: string,
  lat: number,
  lon: number,
  elevationFt: number,
  defaultMct?: number,
  termExtra?: number,
  intlExtra?: number,
  transferNote?: string,
];

const SEEDS: AirportSeed[] = [
  // Core MAN ↔ PLQ route hubs & destinations
  ["MAN", "EGCC", "Manchester Airport", "Manchester", "United Kingdom", "GB", "Europe/London", 53.3537, -2.275, 257, 50, 20, 15, "Skylink Walkway (10–15 min)"],
  ["AMS", "EHAM", "Amsterdam Schiphol", "Amsterdam", "Netherlands", "NL", "Europe/Amsterdam", 52.3105, 4.7683, -11, 60, 10, 30, "Single connected terminal (Piers B–M)"],
  ["CPH", "EKCH", "Copenhagen Airport", "Copenhagen", "Denmark", "DK", "Europe/Copenhagen", 55.6181, 12.6561, 17, 50, 10, 30, "Single connected terminal (Piers A–F)"],
  ["PLQ", "EYPA", "Palanga Airport", "Palanga", "Lithuania", "LT", "Europe/Vilnius", 55.9732, 21.0939, 33, 35, 0, 20, "Small single-terminal airport"],

  // United Kingdom & Ireland
  ["LHR", "EGLL", "London Heathrow", "London", "United Kingdom", "GB", "Europe/London", 51.47, -0.4543, 83, 60, 30, 15, "Flight Connections Bus (15–20 min)"],
  ["LGW", "EGKK", "London Gatwick", "London", "United Kingdom", "GB", "Europe/London", 51.1537, -0.1821, 202, 55, 20, 15, "Inter-Terminal Shuttle (5 min)"],
  ["EDI", "EGPH", "Edinburgh Airport", "Edinburgh", "United Kingdom", "GB", "Europe/London", 55.95, -3.3725, 136, 45, 10, 15, "Single Terminal"],
  ["BHX", "EGBB", "Birmingham Airport", "Birmingham", "United Kingdom", "GB", "Europe/London", 52.4539, -1.748, 327, 45, 10, 15, "Single Terminal"],
  ["STN", "EGSS", "London Stansted", "London", "United Kingdom", "GB", "Europe/London", 51.885, 0.235, 348, 50, 10, 15, "Transit System"],
  ["LTN", "EGGW", "London Luton", "London", "United Kingdom", "GB", "Europe/London", 51.8747, -0.3683, 526, 45, 10, 15, "Single Terminal"],
  ["GLA", "EGPF", "Glasgow Airport", "Glasgow", "United Kingdom", "GB", "Europe/London", 55.8719, -4.4331, 26, 45, 10, 15, "Single Terminal"],
  ["BRS", "EGGD", "Bristol Airport", "Bristol", "United Kingdom", "GB", "Europe/London", 51.3827, -2.7191, 622, 45, 10, 15, "Single Terminal"],
  ["DUB", "EIDW", "Dublin Airport", "Dublin", "Ireland", "IE", "Europe/Dublin", 53.4213, -6.2701, 242, 55, 20, 20, "Terminal 1–2 Walkway (8 min)"],

  // Europe
  ["CDG", "LFPG", "Paris Charles de Gaulle", "Paris", "France", "FR", "Europe/Paris", 49.0097, 2.5479, 392, 60, 25, 20, "CDGVAL Shuttle (10–15 min)"],
  ["FRA", "EDDF", "Frankfurt Airport", "Frankfurt", "Germany", "DE", "Europe/Berlin", 50.0379, 8.5622, 364, 45, 20, 20, "SkyLine People Mover (5–8 min)"],
  ["MUC", "EDDM", "Munich Airport", "Munich", "Germany", "DE", "Europe/Berlin", 48.3537, 11.775, 1487, 45, 20, 15, "Inter-Terminal Bus (10 min)"],
  ["MAD", "LEMD", "Madrid-Barajas", "Madrid", "Spain", "ES", "Europe/Madrid", 40.4983, -3.5676, 2000, 55, 25, 20, "Inter-Terminal Shuttle (15 min)"],
  ["BCN", "LEBL", "Barcelona-El Prat", "Barcelona", "Spain", "ES", "Europe/Madrid", 41.2974, 2.0833, 14, 50, 25, 15, "T1–T2 Shuttle Bus (12 min)"],
  ["FCO", "LIRF", "Rome Fiumicino", "Rome", "Italy", "IT", "Europe/Rome", 41.8003, 12.2389, 15, 50, 20, 15, "SkyBridge / Shuttle"],
  ["ZRH", "LSZH", "Zurich Airport", "Zurich", "Switzerland", "CH", "Europe/Zurich", 47.4647, 8.5492, 1416, 40, 15, 15, "Skymetro (3 min)"],
  ["IST", "LTFM", "Istanbul Airport", "Istanbul", "Turkey", "TR", "Europe/Istanbul", 41.2753, 28.7519, 325, 60, 15, 15, "Single Mega-Terminal"],
  ["LIS", "LPPT", "Lisbon Airport", "Lisbon", "Portugal", "PT", "Europe/Lisbon", 38.7742, -9.1342, 374, 50, 20, 15, "T1–T2 Shuttle"],

  // North America
  ["JFK", "KJFK", "John F. Kennedy International", "New York", "United States", "US", "America/New_York", 40.6413, -73.7781, 13, 45, 25, 30, "AirTrain JFK (7–12 min)"],
  ["EWR", "KEWR", "Newark Liberty International", "Newark", "United States", "US", "America/New_York", 40.6895, -74.1745, 18, 45, 25, 30, "AirTrain Newark (8–12 min)"],
  ["BOS", "KBOS", "Boston Logan International", "Boston", "United States", "US", "America/New_York", 42.3656, -71.0096, 20, 45, 20, 30, "Logan Airport Shuttle"],
  ["IAD", "KIAD", "Washington Dulles", "Washington", "United States", "US", "America/New_York", 38.9531, -77.4565, 313, 45, 20, 30, "AeroTrain / Mobile Lounge"],
  ["MIA", "KMIA", "Miami International", "Miami", "United States", "US", "America/New_York", 25.7959, -80.287, 8, 50, 20, 30, "Skytrain"],
  ["ATL", "KATL", "Hartsfield-Jackson Atlanta", "Atlanta", "United States", "US", "America/New_York", 33.6407, -84.4277, 1026, 45, 15, 30, "Plane Train (3–8 min)"],
  ["ORD", "KORD", "Chicago O'Hare International", "Chicago", "United States", "US", "America/Chicago", 41.9742, -87.9073, 680, 50, 25, 30, "ATS Airport Transit (8–12 min)"],
  ["DFW", "KDFW", "Dallas/Fort Worth International", "Dallas", "United States", "US", "America/Chicago", 32.8998, -97.0403, 607, 45, 15, 30, "Skylink Train (5–9 min)"],
  ["DEN", "KDEN", "Denver International", "Denver", "United States", "US", "America/Denver", 39.8561, -104.6737, 5434, 45, 15, 30, "AGTS Concourse Train"],
  ["LAX", "KLAX", "Los Angeles International", "Los Angeles", "United States", "US", "America/Los_Angeles", 33.9416, -118.4085, 128, 45, 20, 30, "Airside Connector / Shuttle"],
  ["SFO", "KSFO", "San Francisco International", "San Francisco", "United States", "US", "America/Los_Angeles", 37.6213, -122.379, 13, 45, 15, 25, "AirTrain SFO (5–9 min)"],
  ["SEA", "KSEA", "Seattle-Tacoma International", "Seattle", "United States", "US", "America/Los_Angeles", 47.4502, -122.3088, 433, 45, 15, 25, "SEA Underground Train"],
  ["YYZ", "CYYZ", "Toronto Pearson International", "Toronto", "Canada", "CA", "America/Toronto", 43.6777, -79.6248, 569, 55, 20, 25, "Terminal Link Train"],
  ["YVR", "CYVR", "Vancouver International", "Vancouver", "Canada", "CA", "America/Vancouver", 49.1947, -123.1792, 14, 50, 15, 25, "Airside Connector"],

  // Middle East & Asia-Pacific
  ["DXB", "OMDB", "Dubai International", "Dubai", "United Arab Emirates", "AE", "Asia/Dubai", 25.2532, 55.3657, 62, 60, 30, 15, "Concourse Train / Shuttle (10–15 min)"],
  ["DOH", "OTHH", "Hamad International", "Doha", "Qatar", "QA", "Asia/Qatar", 25.2731, 51.6081, 13, 45, 10, 10, "HIA Passenger Train"],
  ["AUH", "OMAA", "Zayed International", "Abu Dhabi", "United Arab Emirates", "AE", "Asia/Dubai", 24.433, 54.6511, 88, 50, 15, 15, "Terminal A Concourses"],
  ["SIN", "WSSS", "Singapore Changi", "Singapore", "Singapore", "SG", "Asia/Singapore", 1.3644, 103.9915, 22, 50, 15, 10, "Changi Skytrain (4–6 min)"],
  ["HKG", "VHHH", "Hong Kong International", "Hong Kong", "Hong Kong", "HK", "Asia/Hong_Kong", 22.308, 113.9185, 28, 50, 15, 15, "Automated People Mover"],
  ["HND", "RJTT", "Tokyo Haneda", "Tokyo", "Japan", "JP", "Asia/Tokyo", 35.5494, 139.7798, 35, 60, 25, 20, "Inter-Terminal Shuttle (8–12 min)"],
  ["NRT", "RJAA", "Tokyo Narita", "Tokyo", "Japan", "JP", "Asia/Tokyo", 35.772, 140.3929, 141, 60, 25, 20, "Terminal Shuttle Bus"],
  ["ICN", "RKSI", "Seoul Incheon", "Seoul", "South Korea", "KR", "Asia/Seoul", 37.4602, 126.4407, 23, 55, 20, 15, "IAT Shuttle Train"],
  ["SYD", "YSSY", "Sydney Kingsford Smith", "Sydney", "Australia", "AU", "Australia/Sydney", -33.9399, 151.1753, 21, 60, 25, 25, "T-Bus Transfer (10 min)"],
  ["MEL", "YMML", "Melbourne Airport", "Melbourne", "Australia", "AU", "Australia/Melbourne", -37.669, 144.841, 434, 55, 15, 25, "Airside Walkway"],
  ["AKL", "NZAA", "Auckland Airport", "Auckland", "New Zealand", "NZ", "Pacific/Auckland", -37.0082, 174.785, 23, 55, 20, 25, "Inter-Terminal Bus (10 min)"],
];

/** 29 Schengen Area member countries (ISO 3166-1 alpha-2). */
export const SCHENGEN_COUNTRY_CODES = new Set([
  "AT", "BE", "BG", "CH", "CZ", "DE", "DK", "EE", "ES", "FI",
  "FR", "GR", "HR", "HU", "IS", "IT", "LI", "LT", "LU", "LV",
  "MT", "NL", "NO", "PL", "PT", "RO", "SE", "SI", "SK",
]);

export const AIRPORTS: Record<string, Airport> = Object.fromEntries(
  SEEDS.map(
    ([
      iata,
      icao,
      name,
      city,
      country,
      countryCode,
      timezone,
      lat,
      lon,
      elevationFt,
      defaultMctMinutes = 45,
      terminalChangeExtraMinutes = 20,
      internationalExtraMinutes = 20,
      transferNote = "Inter-terminal transfer",
    ]) => [
      iata,
      {
        iata,
        icao,
        name,
        city,
        country,
        countryCode,
        timezone,
        lat,
        lon,
        elevationFt,
        defaultMctMinutes,
        terminalChangeExtraMinutes,
        internationalExtraMinutes,
        transferNote,
      },
    ]
  )
);

export function getAirport(iata: string): Airport | undefined {
  return AIRPORTS[iata.trim().toUpperCase()];
}

/** Resolve airport metadata from a leg's embedded global lookup first, then curated hubs. */
export function resolveAirport(iata: string, leg?: Pick<FlightLeg, "originIata" | "destinationIata" | "originAirport" | "destinationAirport">): Airport | undefined {
  const code = iata.trim().toUpperCase();
  if (leg?.originIata === code && leg.originAirport) return leg.originAirport;
  if (leg?.destinationIata === code && leg.destinationAirport) return leg.destinationAirport;
  return AIRPORTS[code];
}

export function isSameCountry(a: Airport, b: Airport): boolean {
  if (a.countryCode && b.countryCode) {
    return a.countryCode.toUpperCase() === b.countryCode.toUpperCase();
  }
  return a.country.trim().toLowerCase() === b.country.trim().toLowerCase();
}

export function isSchengenAirport(airport: Airport): boolean {
  if (!airport.countryCode) return false;
  return SCHENGEN_COUNTRY_CODES.has(airport.countryCode.toUpperCase());
}

/**
 * Determine whether a transit through a Schengen hub crosses the external Schengen border.
 * Example: MAN (GB) -> AMS (NL) -> PLQ (LT) returns "entering".
 * Example: PLQ (LT) -> CPH (DK) -> MAN (GB) returns "exiting".
 */
export function getSchengenCrossing(
  origin: Airport | undefined,
  hub: Airport | undefined,
  nextDest: Airport | undefined
): "none" | "entering" | "exiting" {
  if (!hub || !origin || !nextDest || !isSchengenAirport(hub)) {
    return "none";
  }
  const originInSchengen = isSchengenAirport(origin);
  const nextInSchengen = isSchengenAirport(nextDest);

  if (!originInSchengen && nextInSchengen) return "entering";
  if (originInSchengen && !nextInSchengen) return "exiting";
  return "none";
}

export function listAirports(): Airport[] {
  return Object.values(AIRPORTS);
}

const NM_TO_STATUTE_MILES = 1.15078;

/** Find the closest curated airport within maxRadiusMiles of the given coordinates. */
export function findNearestAirport(
  lat: number,
  lon: number,
  maxRadiusMiles = 12
): { airport: Airport; distanceMiles: number } | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

  let best: { airport: Airport; distanceMiles: number } | null = null;
  for (const airport of Object.values(AIRPORTS)) {
    const distanceMiles =
      greatCircleDistanceNm(lat, lon, airport.lat, airport.lon) * NM_TO_STATUTE_MILES;
    if (distanceMiles <= maxRadiusMiles && (!best || distanceMiles < best.distanceMiles)) {
      best = { airport, distanceMiles };
    }
  }

  return best ? { airport: best.airport, distanceMiles: Math.round(best.distanceMiles) } : null;
}
