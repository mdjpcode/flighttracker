import type { Airport, ComputedLeg, FlightTelemetry } from "./types";

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const EARTH_RADIUS_NM = 3440.065;

export interface GeoPoint {
  lat: number;
  lon: number;
  altitudeFt: number;
}

/** Compute great-circle distance in nautical miles using the haversine formula. */
export function greatCircleDistanceNm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const phi1 = lat1 * DEG_TO_RAD;
  const phi2 = lat2 * DEG_TO_RAD;
  const dPhi = (lat2 - lat1) * DEG_TO_RAD;
  const dLambda = (lon2 - lon1) * DEG_TO_RAD;

  const a =
    Math.sin(dPhi / 2) ** 2 +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(dLambda / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return EARTH_RADIUS_NM * c;
}

/** Compute initial compass bearing in degrees [0, 360) from point 1 to point 2. */
export function computeBearingDeg(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const phi1 = lat1 * DEG_TO_RAD;
  const phi2 = lat2 * DEG_TO_RAD;
  const dLambda = (lon2 - lon1) * DEG_TO_RAD;

  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  const theta = Math.atan2(y, x) * RAD_TO_DEG;
  return (theta + 360) % 360;
}

/** Spherical linear interpolation (slerp) along a great-circle arc. */
export function interpolateGreatCircle(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
  fraction: number
): { lat: number; lon: number } {
  const f = Math.min(1, Math.max(0, fraction));
  const phi1 = lat1 * DEG_TO_RAD;
  const lam1 = lon1 * DEG_TO_RAD;
  const phi2 = lat2 * DEG_TO_RAD;
  const lam2 = lon2 * DEG_TO_RAD;

  const x1 = Math.cos(phi1) * Math.cos(lam1);
  const y1 = Math.cos(phi1) * Math.sin(lam1);
  const z1 = Math.sin(phi1);

  const x2 = Math.cos(phi2) * Math.cos(lam2);
  const y2 = Math.cos(phi2) * Math.sin(lam2);
  const z2 = Math.sin(phi2);

  const dot = Math.min(1, Math.max(-1, x1 * x2 + y1 * y2 + z1 * z2));
  const omega = Math.acos(dot);

  if (omega < 1e-6) {
    return { lat: lat1, lon: lon1 };
  }

  const sinOmega = Math.sin(omega);
  const a = Math.sin((1 - f) * omega) / sinOmega;
  const b = Math.sin(f * omega) / sinOmega;

  const x = a * x1 + b * x2;
  const y = a * y1 + b * y2;
  const z = a * z1 + b * z2;

  return {
    lat: Math.atan2(z, Math.sqrt(x * x + y * y)) * RAD_TO_DEG,
    lon: Math.atan2(y, x) * RAD_TO_DEG,
  };
}

/**
 * Realistic climb / cruise / descent altitude curve in feet.
 * Climbs smoothly in first 12%, cruises in middle, descends in final 15%.
 */
export function altitudeAtProgressFt(
  progress: number,
  cruiseAltitudeFt: number,
  originElevationFt = 0,
  destElevationFt = 0
): number {
  const p = Math.min(1, Math.max(0, progress));
  if (p <= 0) return originElevationFt;
  if (p >= 1) return destElevationFt;

  const climbEnd = 0.12;
  const descentStart = 0.85;

  if (p < climbEnd) {
    const t = p / climbEnd;
    const eased = 1 - (1 - t) * (1 - t);
    return Math.round(originElevationFt + eased * (cruiseAltitudeFt - originElevationFt));
  }

  if (p > descentStart) {
    const t = (p - descentStart) / (1 - descentStart);
    const eased = 1 - t * t;
    return Math.round(destElevationFt + eased * (cruiseAltitudeFt - destElevationFt));
  }

  // Slight step-climb realism during cruise
  const cruiseFraction = (p - climbEnd) / (descentStart - climbEnd);
  const stepVariation = Math.sin(cruiseFraction * Math.PI) * 800;
  return Math.round(cruiseAltitudeFt + stepVariation);
}

/** Generate 3D great-circle route points with realistic altitude profile for CesiumJS. */
export function buildFlightRoutePoints(
  origin: Airport,
  destination: Airport,
  cruiseAltitudeFt: number,
  segments = 64
): GeoPoint[] {
  const count = Math.max(2, segments);
  const points: GeoPoint[] = [];

  for (let i = 0; i <= count; i++) {
    const fraction = i / count;
    const { lat, lon } = interpolateGreatCircle(
      origin.lat,
      origin.lon,
      destination.lat,
      destination.lon,
      fraction
    );
    const altitudeFt = altitudeAtProgressFt(
      fraction,
      cruiseAltitudeFt,
      origin.elevationFt,
      destination.elevationFt
    );
    points.push({ lat, lon, altitudeFt });
  }

  return points;
}

function buildAltitudeProfile(
  progress: number,
  cruiseAltitudeFt: number,
  originElevationFt: number,
  destElevationFt: number
): number[] {
  const profileSteps = 24;
  const safeMaxAlt = Math.max(cruiseAltitudeFt, originElevationFt, destElevationFt, 1000);
  const clampedP = Math.max(0.05, Math.min(1, progress));
  const profile: number[] = [];
  for (let i = 0; i <= profileSteps; i++) {
    const sampleP = (i / profileSteps) * clampedP;
    profile.push(
      altitudeAtProgressFt(sampleP, safeMaxAlt, originElevationFt, destElevationFt)
    );
  }
  return profile;
}

/** Compute telemetry for a leg, preferring real livePosition telemetry when available. */
export function computeLegTelemetry(
  leg: ComputedLeg,
  origin: Airport,
  destination: Airport,
  progress: number
): FlightTelemetry {
  const p = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0;
  const totalNm = Math.round(
    greatCircleDistanceNm(origin.lat, origin.lon, destination.lat, destination.lon)
  );

  if (leg.livePosition) {
    const remainingNm = Math.max(
      0,
      Math.round(
        greatCircleDistanceNm(
          leg.livePosition.lat,
          leg.livePosition.lon,
          destination.lat,
          destination.lon
        )
      )
    );
    const liveProgress =
      totalNm > 0 ? Math.min(1, Math.max(0, 1 - remainingNm / totalNm)) : p;
    const elapsedMinutes = Math.round(leg.durationMinutes * liveProgress);
    const remainingMinutes = Math.max(0, leg.durationMinutes - elapsedMinutes);

    return {
      lat: leg.livePosition.lat,
      lon: leg.livePosition.lon,
      altitudeFt: Math.max(0, leg.livePosition.altitudeFt),
      groundSpeedKts: Math.max(0, leg.livePosition.groundSpeedKts),
      headingDeg: Math.round(((leg.livePosition.headingDeg % 360) + 360) % 360),
      verticalRateFpm: leg.livePosition.verticalRateFpm,
      progress: liveProgress,
      totalNm,
      remainingNm,
      elapsedMinutes,
      remainingMinutes,
      altitudeProfile: buildAltitudeProfile(
        liveProgress,
        Math.max(leg.livePosition.altitudeFt, leg.cruiseAltitudeFt),
        origin.elevationFt,
        destination.elevationFt
      ),
      isLivePosition: true,
    };
  }

  const current = interpolateGreatCircle(
    origin.lat,
    origin.lon,
    destination.lat,
    destination.lon,
    p
  );
  const ahead = interpolateGreatCircle(
    origin.lat,
    origin.lon,
    destination.lat,
    destination.lon,
    Math.min(1, p + 0.01)
  );

  const remainingNm = Math.max(0, Math.round(totalNm * (1 - p)));
  const altitudeFt = altitudeAtProgressFt(
    p,
    leg.cruiseAltitudeFt,
    origin.elevationFt,
    destination.elevationFt
  );

  const prevAlt = altitudeAtProgressFt(
    Math.max(0, p - 0.005),
    leg.cruiseAltitudeFt,
    origin.elevationFt,
    destination.elevationFt
  );
  const deltaMinutes = Math.max(0.5, leg.durationMinutes * 0.005);
  const verticalRateFpm =
    p <= 0.001 || p >= 0.999 ? 0 : Math.round((altitudeFt - prevAlt) / deltaMinutes);

  const headingDeg =
    p >= 0.999
      ? Math.round(computeBearingDeg(origin.lat, origin.lon, destination.lat, destination.lon))
      : Math.round(computeBearingDeg(current.lat, current.lon, ahead.lat, ahead.lon));

  const speedFactor =
    p < 0.08 ? 0.62 + (p / 0.08) * 0.38 : p > 0.9 ? 1 - ((p - 0.9) / 0.1) * 0.45 : 1;
  const groundSpeedKts =
    p <= 0 || p >= 1 ? 0 : Math.round(leg.cruiseSpeedKts * speedFactor);

  const elapsedMinutes = Math.round(leg.durationMinutes * p);
  const remainingMinutes = Math.max(0, leg.durationMinutes - elapsedMinutes);

  return {
    lat: current.lat,
    lon: current.lon,
    altitudeFt,
    groundSpeedKts,
    headingDeg,
    verticalRateFpm,
    progress: p,
    totalNm,
    remainingNm,
    elapsedMinutes,
    remainingMinutes,
    altitudeProfile: buildAltitudeProfile(
      p,
      leg.cruiseAltitudeFt,
      origin.elevationFt,
      destination.elevationFt
    ),
    isLivePosition: false,
  };
}

export function headingToCompass(deg: number): string {
  const dirs = [
    "N",
    "NNE",
    "NE",
    "ENE",
    "E",
    "ESE",
    "SE",
    "SSE",
    "S",
    "SSW",
    "SW",
    "WSW",
    "W",
    "WNW",
    "NW",
    "NNW",
  ];
  const normalized = ((deg % 360) + 360) % 360;
  return dirs[Math.round(normalized / 22.5) % 16];
}
