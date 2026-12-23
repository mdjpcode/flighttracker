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

export interface Airport {
  iata: string;
  icao: string;
  name: string;
  city: string;
  country: string;
  countryCode?: string;
  timezone?: string;
  lat: number;
  lon: number;
  elevationFt: number;
  defaultMctMinutes: number;
  terminalChangeExtraMinutes: number;
  internationalExtraMinutes: number;
  transferNote: string;
}

export type LivePositionSource = "aviationstack" | "airlabs" | "adsb.lol";
export type FlightDataSource = "aviationstack" | "airlabs";

export interface LivePosition {
  lat: number;
  lon: number;
  altitudeFt: number;
  groundSpeedKts: number;
  headingDeg: number;
  verticalRateFpm: number;
  updatedAtUtc: string;
  source?: LivePositionSource;
  icao24?: string;
}

export interface FlightLeg {
  id: string;
  flightNumber: string;
  callsign: string;
  airline: string;
  aircraft: string;
  registration: string;
  icao24?: string;
  originIata: string;
  destinationIata: string;
  originTimezone?: string;
  destinationTimezone?: string;
  originAirport?: Airport;
  destinationAirport?: Airport;
  flightDate?: string;
  scheduledDepartureUtc: string;
  scheduledArrivalUtc: string;
  estimatedDepartureUtc?: string;
  estimatedArrivalUtc?: string;
  departureTerminal: string;
  departureGate: string;
  arrivalTerminal: string;
  arrivalGate: string;
  status: FlightStatus;
  delayMinutes: number;
  cruiseAltitudeFt: number;
  cruiseSpeedKts: number;
  /** Real-time telemetry when provided by AviationStack, AirLabs, or ADSB.lol. */
  livePosition?: LivePosition;
  dataSource?: FlightDataSource;
  lastUpdatedUtc?: string;
}

export interface ComputedLeg extends FlightLeg {
  effectiveDelayMinutes: number;
  estimatedDepartureUtc: string;
  estimatedArrivalUtc: string;
  durationMinutes: number;
  progress: number;
}

export interface ConnectionAssessment {
  fromLegId: string;
  toLegId: string;
  airportIata: string;
  toAirportIata?: string;
  airportChange: boolean;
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
  isLivePosition: boolean;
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
  registration?: string;
  aircraftType?: string;
}

export interface AircraftPhoto {
  thumbnailSrc: string;
  largeSrc: string;
  link: string;
  photographer: string;
}

export interface AircraftRouteInfo {
  callsign: string;
  airlineName?: string;
  originIata?: string;
  originIcao?: string;
  originName?: string;
  destIata?: string;
  destIcao?: string;
  destName?: string;
}

export interface AircraftEnrichment {
  hex?: string;
  registration?: string;
  manufacturer?: string;
  typeName?: string;
  icaoType?: string;
  owner?: string;
  photo: AircraftPhoto | null;
  route: AircraftRouteInfo | null;
  routeChecked: boolean;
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
  source: "noaa";
  tafRaw?: string;
  tafValidFrom?: string;
  tafValidTo?: string;
}

export interface AirspaceHazard {
  id: string;
  hazard: string;
  severity?: string;
  fir?: string;
  minAltFt: number | null;
  maxAltFt: number | null;
  validFrom?: string;
  validTo?: string;
  rawText: string;
  /** Array of polygons, each an array of [lon, lat] WGS84 coordinate pairs. */
  polygons: Array<Array<[number, number]>>;
}

export type DisruptionType = "ground_stop" | "ground_delay" | "closure" | "other";

export interface AirportDisruption {
  airport: string;
  type: DisruptionType;
  headline: string;
  reason: string;
  avgDelayMinutes?: number;
  maxDelayMinutes?: number;
  endTimeText?: string;
  active: boolean;
  partialRestriction?: boolean;
  updatedAt: string;
}

export interface RadarFrame {
  time: number;
  path: string;
  tileUrlTemplate: string;
}

export interface HealthStatus {
  aviationStackConfigured: boolean;
  airLabsConfigured: boolean;
  adsbLolKeyConfigured: boolean;
  openSkyAuthConfigured: boolean;
  cesiumIonConfigured: boolean;
  timestamp: string;
}
