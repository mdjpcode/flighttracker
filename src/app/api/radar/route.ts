import { NextResponse } from "next/server";
import type { RadarFrame } from "@/lib/types";

interface RainViewerResponse {
  host?: string;
  radar?: {
    past?: Array<{ time: number; path: string }>;
    nowcast?: Array<{ time: number; path: string }>;
  };
}

export async function GET() {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);

    const res = await fetch("https://api.rainviewer.com/public/weather-maps.json", {
      signal: controller.signal,
      headers: { "User-Agent": "AeroFlight3D/1.0" },
      next: { revalidate: 300 },
    });
    clearTimeout(timeout);

    if (!res.ok) {
      throw new Error(`RainViewer returned HTTP ${res.status}`);
    }

    const data = (await res.json()) as RainViewerResponse;
    const host = data.host ?? "https://tilecache.rainviewer.com";
    const past = data.radar?.past ?? [];
    const latest = past[past.length - 1];

    if (!latest) {
      return NextResponse.json(
        { frame: null, warning: "No RainViewer radar frames available." },
        { status: 200 }
      );
    }

    const frame: RadarFrame = {
      time: latest.time,
      path: latest.path,
      tileUrlTemplate: `${host}${latest.path}/256/{z}/{x}/{y}/2/1_1.png`,
    };

    return NextResponse.json({ frame });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown radar error";
    return NextResponse.json(
      {
        frame: null,
        warning: `Live precipitation radar unavailable (${message}).`,
      },
      { status: 200 }
    );
  }
}
