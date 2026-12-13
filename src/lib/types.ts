export type FlightStatus =
  | "scheduled"
  | "boarding"
  | "in_flight"
  | "landed"
  | "delayed"
  | "cancelled";

export type ConnectionRiskLevel =
  | "safe"
  | "tight"
  | "at_risk"
  | "missed"
  | "cancelled";

export interface AtcFeed {
  id: string;
  label: string;
  frequency: string;
  facility: "Tower" | "Approach" | "Departure" | "Ground" | "Center";
  liveAtcUrl?: string;
  streamUrl?: string;
}

export interface Airport {
  iata: string;
  icao: string;
  name: string;
  city: string;
  country: string;
  lat: number;
  lon: number;
  elevationFt: number;
  timezone: string;
  defaultMctMinutes: number;
  terminalChangeExtraMinutes: number;
  internationalExtraMinutes: number;
  transferNote: string;
  atcFeeds: AtcFeed[];
  atcRestrictedNote?: string;
}

export interface FlightLeg {
  id: string;
  flightNumber: string;
  callsign: string;
  airline: string;
  aircraft: string;
  registration: string;
  originIata: string;
  destinationIata: string;
  scheduledDepartureUtc: string;
  scheduledArrivalUtc: string;
  departureTerminal: string;
  departureGate: string;
  arrivalTerminal: string;
  arrivalGate: string;
  status: FlightStatus;
  /** Baseline delay in minutes before user-simulated extra delay. */
  delayMinutes: number;
  /** Baseline progress along route (0..1) for in-flight legs. */
  baseProgress: number;
  cruiseAltitudeFt: number;
  cruiseSpeedKts: number;
}

export interface ComputedLeg extends FlightLeg {
  effectiveDelayMinutes: number;
  estimatedDepartureUtc: string;
  estimatedArrivalUtc: string;
  durationMinutes: number;
}

export interface ConnectionAssessment {
  fromLegId: string;
  toLegId: string;
  airportIata: string;
  scheduledLayoverMinutes: number;
  effectiveBufferMinutes: number;
  minimumConnectionMinutes: number;
  terminalChange: boolean;
  fromTerminal: string;
  toTerminal: string;
  fromGate: string;
  toGate: string;
  transferNote: string;
  isInternationalTransfer: boolean;
  riskLevel: ConnectionRiskLevel;
  headline: string;
  detail: string;
}

export interface Journey {
  id: string;
  travelerName: string;
  title: string;
  subtitle: string;
  legs: FlightLeg[];
}

export interface FlightTelemetry {
  lat: number;
  lon: number;
  altitudeFt: number;
  groundSpeedKts: number;
  headingDeg: number;
  verticalRateFpm: number;
  progress: number;
  totalNm: number;
  remainingNm: number;
  elapsedMinutes: number;
  remainingMinutes: number;
  altitudeProfile: number[];
}

export interface LiveAircraft {
  icao24: string;
  callsign: string;
  originCountry: string;
  lat: number;
  lon: number;
  altitudeFt: number;
  groundSpeedKts: number;
  headingDeg: number;
  verticalRateFpm: number;
  onGround: boolean;
}

export type FlightCategory = "VFR" | "MVFR" | "IFR" | "LIFR";

export interface AirportWeather {
  icao: string;
  iata?: string;
  rawMetar: string;
  tempC: number | null;
  windDirDeg: number | null;
  windSpeedKts: number | null;
  windGustKts: number | null;
  visibilitySm: string | null;
  flightCategory: FlightCategory;
  condition: string;
  observedAt: string;
  source: "noaa" | "fallback";
}

export interface RadarFrame {
  time: number;
  path: string;
  tileUrlTemplate: string;
}
