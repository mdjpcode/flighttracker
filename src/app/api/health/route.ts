import { NextResponse } from "next/server";
import type { HealthStatus } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET() {
  const status: HealthStatus = {
    aviationStackConfigured: Boolean(process.env.AVIATIONSTACK_API_KEY?.trim()),
    airLabsConfigured: Boolean(process.env.AIRLABS_API_KEY?.trim()),
    adsbLolKeyConfigured: Boolean(process.env.ADSBLOL_API_KEY?.trim()),
    openSkyAuthConfigured: Boolean(
      process.env.OPENSKY_CLIENT_ID?.trim() &&
        process.env.OPENSKY_CLIENT_SECRET?.trim()
    ),
    cesiumIonConfigured: Boolean(
      process.env.NEXT_PUBLIC_CESIUM_ION_TOKEN?.trim()
    ),
    timestamp: new Date().toISOString(),
  };

  return NextResponse.json(status);
}
