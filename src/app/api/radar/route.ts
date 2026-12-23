import { NextResponse } from "next/server";
import { fetchWithTimeout, safeReadJson, sanitizeErrorMessage } from "@/lib/http";
import type { RadarFrame } from "@/lib/types";

interface RainViewerResponse {
  host?: string;
  radar?: {
    past?: Array<{ time: number; path: string }>;
  };
}

function isValidHttpsHost(host: string): boolean {
  try {
    const url = new URL(host);
    return url.protocol === "https:";
  } catch {
    return false;
  }
}

export async function GET() {
  try {
    const res = await fetchWithTimeout(
      "https://api.rainviewer.com/public/weather-maps.json",
      {
        headers: { "User-Agent": "AeroFlight3D/1.0" },
        next: { revalidate: 300 },
      },
      6000
    );

    if (!res.ok) {
      throw new Error(`RainViewer returned HTTP ${res.status}`);
    }

    const data = await safeReadJson<RainViewerResponse>(res);
    const candidateHost = data?.host?.trim() || "https://tilecache.rainviewer.com";
    const host = isValidHttpsHost(candidateHost)
      ? candidateHost.replace(/\/+$/, "")
      : "https://tilecache.rainviewer.com";

    const past = Array.isArray(data?.radar?.past) ? data.radar.past : [];
    const frames: RadarFrame[] = past
      .filter(
        (item) =>
          item &&
          typeof item.time === "number" &&
          Number.isFinite(item.time) &&
          typeof item.path === "string" &&
          item.path.startsWith("/")
      )
      .slice(-12)
      .map((item) => ({
        time: item.time,
        path: item.path,
        tileUrlTemplate: `${host}${item.path}/256/{z}/{x}/{y}/2/1_1.png`,
      }));

    const latest = frames[frames.length - 1];

    if (!latest) {
      return NextResponse.json(
        { frame: null, frames: [], warning: "No RainViewer radar frames available." },
        { status: 200 }
      );
    }

    return NextResponse.json({ frame: latest, frames });
  } catch (error) {
    const message = sanitizeErrorMessage(
      error instanceof Error ? error.message : "Unknown radar error"
    );
    return NextResponse.json(
      {
        frame: null,
        frames: [],
        warning: `Live precipitation radar unavailable (${message}).`,
      },
      { status: 200 }
    );
  }
}
