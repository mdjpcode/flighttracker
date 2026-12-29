export type FlightStatus =
  | "scheduled"
  | "boarding"
  | "in_flight"
  | "landed"
  | "diverted"
  | "incident"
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
export type FlightDataSource = "aviationstack" | "airlabs" | "aerodatabox";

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
  /** Optional user-entered tail registration override saved locally. */
  manualRegistration?: string;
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
  /** Baggage reclaim carousel/belt at arrival airport when published by provider. */
  arrivalBaggage?: string;
  status: FlightStatus;
  delayMinutes: number;
  departureDelayMinutes?: number;
  arrivalDelayMinutes?: number;
  cruiseAltitudeFt: number;
  cruiseSpeedKts: number;
  /** Real-time telemetry when provided by AviationStack, AirLabs, or ADSB.lol. */
  livePosition?: LivePosition;
  /** User opted in to trying live updates for this manually saved flight. */
  pendingLiveLookup?: boolean;
  statusDetail?: "gate_closed" | "possible_cancellation";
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

export type SchengenCrossing = "none" | "entering" | "exiting";

export interface ConnectionAssessment {
  fromLegId: string;
  toLegId: string;
  airportIata: string;
  toAirportIata?: string;
  airportChange: boolean;
  scheduledLayoverMinutes: number;
  effectiveBufferMinutes: number;
  terminalChange: boolean;
  fromTerminal: string;
  toTerminal: string;
  fromGate: string;
  toGate: string;
  isInternationalTransfer: boolean;
  schengenCrossing: SchengenCrossing;
  riskLevel: ConnectionRiskLevel;
  headline: string;
}

export interface Journey {
  id: string;
  travelerName: string;
  title: string;
  subtitle: string;
  /** Optional user-selected travel date (YYYY-MM-DD) for date-locked lookups/refreshes. */
  travelDate?: string;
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

export type InboundState =
  | "at_origin"
  | "approaching"
  | "elsewhere"
  | "unavailable";

export type InboundUnavailableReason =
  | "unassigned"
  | "no_signal"
  | "unknown_origin";

export interface InboundAirportRef {
  iata: string;
  city: string;
  name?: string;
}

export interface InboundAircraftStatus {
  state: InboundState;
  reason?: InboundUnavailableReason;
  headline: string;
  detail: string;
  originIata?: string;
  currentAirport?: InboundAirportRef;
  registration?: string;
  currentCallsign?: string;
  previousRoute?: string;
  routeOriginIata?: string;
  routeDestIata?: string;
  distanceMiles?: number;
  altitudeFt?: number;
  groundSpeedKts?: number;
  headingDeg?: number;
  estimatedMinutesOut?: number;
  routeProgressPct?: number;
  onGround?: boolean;
  positionUpdatedAtUtc?: string;
  source?: "adsb.lol" | "airlabs";
  checkedAtUtc: string;
}

export interface AirportWeather {
  icao: string;
  iata?: string;
  tempC: number | null;
  windDirDeg: number | null;
  windSpeedKts: number | null;
  windGustKts: number | null;
  windSpeedMph: number | null;
  windGustMph: number | null;
  visibilitySm: string | null;
  flightCategory: FlightCategory;
  condition: string;
  isPoorWeather: boolean;
  weatherWarning?: string;
  observedAt: string;
  source: "noaa";
}

export interface RadarFrame {
  time: number;
  path: string;
  tileUrlTemplate: string;
}

export interface CphPassportQueue {
  name: string;
  fromMinutes: number | null;
  toMinutes: number | null;
  waitMinutes: number | null;
  message?: string;
}

export interface CphPassportControlInfo {
  status: "live" | "estimated" | "unconfigured" | "unavailable" | "not_required";
  locationName?: string;
  queues: CphPassportQueue[];
  minMinutes: number | null;
  maxMinutes: number | null;
  updatedAtUtc?: string;
  cached?: boolean;
  stale?: boolean;
  error?: string;
}

export interface CphTransferInfo {
  airportIata: "CPH";
  fromGate: string;
  toGate: string;
  walkMinutes: number | null;
  walkIsEstimate: true;
  walkNote: string;
  requiresPassportControl: boolean;
  passportControl: CphPassportControlInfo;
  security?: CphPassportControlInfo;
  mapUrl: string;
  checkedAtUtc: string;
  cphApiConfigured: boolean;
}

export interface HealthStatus {
  aviationStackConfigured: boolean;
  airLabsConfigured: boolean;
  aeroDataBoxConfigured: boolean;
  adsbLolKeyConfigured: boolean;
  cphApiConfigured: boolean;
  cesiumIonConfigured: boolean;
  timestamp: string;
}
