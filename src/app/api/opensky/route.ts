import { NextRequest, NextResponse } from "next/server";
import { fetchWithTimeout, safeReadJson, sanitizeErrorMessage } from "@/lib/http";
import type { LiveAircraft } from "@/lib/types";

const METERS_TO_FEET = 3.28084;
const MPS_TO_KNOTS = 1.94384;
const MPS_TO_FPM = 196.8504;
const OPENSKY_TOKEN_URL =
  "https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token";

let cachedToken: { accessToken: string; expiresAt: number } | null = null;
let inflightTokenPromise: Promise<string | null> | null = null;

function parseBoundedNumber(
  raw: string | null,
  fallback: number,
  min: number,
  max: number
): number | null {
  if (raw === null || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min || value > max) {
    return null;
  }
  return value;
}

async function getOpenSkyBearerToken(): Promise<string | null> {
  const clientId = process.env.OPENSKY_CLIENT_ID?.trim();
  const clientSecret = process.env.OPENSKY_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;

  const nowMs = Date.now();
  if (cachedToken && cachedToken.expiresAt - 60_000 > nowMs) {
    return cachedToken.accessToken;
  }

  if (inflightTokenPromise) {
    return inflightTokenPromise;
  }

  inflightTokenPromise = (async () => {
    try {
      const body = new URLSearchParams({
        grant_type: "client_credentials",
        client_id: clientId,
        client_secret: clientSecret,
      });

      const res = await fetchWithTimeout(
        OPENSKY_TOKEN_URL,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            "User-Agent": "AeroFlight3D/1.0",
          },
          body: body.toString(),
          cache: "no-store",
        },
        6000
      );

      if (!res.ok) {
        cachedToken = null;
        return null;
      }

      const data = await safeReadJson<{ access_token?: string; expires_in?: number }>(res);
      if (!data?.access_token) {
        cachedToken = null;
        return null;
      }

      const expiresInMs =
        typeof data.expires_in === "number" && data.expires_in > 0
          ? data.expires_in * 1000
          : 25 * 60_000;

      cachedToken = {
        accessToken: data.access_token,
        expiresAt: Date.now() + expiresInMs,
      };
      return cachedToken.accessToken;
    } catch {
      cachedToken = null;
      return null;
    } finally {
      inflightTokenPromise = null;
    }
  })();

  return inflightTokenPromise;
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;

  // Default bounding box covers UK / Western Europe / North Atlantic gateway
  const lamin = parseBoundedNumber(params.get("lamin"), 36, -90, 90);
  const lamax = parseBoundedNumber(params.get("lamax"), 58, -90, 90);
  const lomin = parseBoundedNumber(params.get("lomin"), -15, -180, 180);
  const lomax = parseBoundedNumber(params.get("lomax"), 15, -180, 180);

  if (
    lamin === null ||
    lamax === null ||
    lomin === null ||
    lomax === null ||
    lamin >= lamax ||
    lomin >= lomax
  ) {
    return NextResponse.json(
      { error: "Invalid bounding box parameters (lamin, lamax, lomin, lomax)." },
      { status: 400 }
    );
  }

  try {
    const token = await getOpenSkyBearerToken();
    const headers: Record<string, string> = { "User-Agent": "AeroFlight3D/1.0" };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const url = `https://opensky-network.org/api/states/all?lamin=${lamin}&lomin=${lomin}&lamax=${lamax}&lomax=${lomax}`;
    const res = await fetchWithTimeout(
      url,
      {
        headers,
        cache: "no-store",
      },
      7000
    );

    if (res.status === 429) {
      return NextResponse.json(
        {
          aircraft: [],
          source: "rate-limited",
          warning:
            "OpenSky rate limit reached. Add OPENSKY_CLIENT_ID and OPENSKY_CLIENT_SECRET for higher OAuth2 quota.",
        },
        { status: 200 }
      );
    }

    if (!res.ok) {
      throw new Error(`OpenSky returned HTTP ${res.status}`);
    }

    const data = await safeReadJson<{ states?: unknown[][] | null }>(res);
    const rawStates = Array.isArray(data?.states) ? data.states : [];

    const aircraft: LiveAircraft[] = [];
    for (const s of rawStates) {
      const lon = typeof s[5] === "number" && Number.isFinite(s[5]) ? s[5] : null;
      const lat = typeof s[6] === "number" && Number.isFinite(s[6]) ? s[6] : null;
      if (lat === null || lon === null || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
        continue;
      }

      const baroAltM = typeof s[7] === "number" && Number.isFinite(s[7]) ? s[7] : 0;
      const onGround = Boolean(s[8]);
      const velocityMps = typeof s[9] === "number" && Number.isFinite(s[9]) ? s[9] : 0;
      const heading = typeof s[10] === "number" && Number.isFinite(s[10]) ? s[10] : 0;
      const vertRateMps = typeof s[11] === "number" && Number.isFinite(s[11]) ? s[11] : 0;
      const callsign = typeof s[1] === "string" ? s[1].trim() : "";

      if (onGround && velocityMps < 15) continue;

      aircraft.push({
        icao24: String(s[0] ?? ""),
        callsign: callsign || String(s[0] ?? "UNKNOWN").toUpperCase(),
        originCountry: String(s[2] ?? "Unknown"),
        lat,
        lon,
        altitudeFt: Math.max(0, Math.round(baroAltM * METERS_TO_FEET)),
        groundSpeedKts: Math.max(0, Math.round(velocityMps * MPS_TO_KNOTS)),
        headingDeg: Math.round(((heading % 360) + 360) % 360),
        verticalRateFpm: Math.round(vertRateMps * MPS_TO_FPM),
        onGround,
      });

      if (aircraft.length >= 100) break;
    }

    return NextResponse.json({
      aircraft,
      source: token ? "opensky-oauth" : "opensky-anon",
      fetchedAt: new Date().toISOString(),
    });
  } catch (error) {
    const message = sanitizeErrorMessage(
      error instanceof Error ? error.message : "Unknown OpenSky error"
    );
    return NextResponse.json({
      aircraft: [],
      source: "unavailable",
      warning: `OpenSky live ADS-B feed temporarily unavailable (${message}).`,
    });
  }
}
