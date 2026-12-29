"use client";

import {
  AlertTriangle,
  Cloud,
  CloudSun,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  Sun,
  Wind,
} from "lucide-react";
import { getAirport } from "@/lib/airports";
import { assessPalangaWind, type WindSeverity } from "@/lib/weatherFormat";
import type { AirportWeather } from "@/lib/types";

interface WeatherStripProps {
  weatherList: AirportWeather[];
  weatherError?: string | null;
}

export function WeatherIcon({ condition }: { condition: string }) {
  const lower = condition.toLowerCase();
  if (lower.includes("thunder")) return <CloudLightning className="h-4 w-4 text-md-amber" />;
  if (lower.includes("snow") || lower.includes("hail") || lower.includes("sleet")) {
    return <CloudSnow className="h-4 w-4 text-md-primary" />;
  }
  if (lower.includes("rain") || lower.includes("drizzle")) {
    return <CloudRain className="h-4 w-4 text-md-primary" />;
  }
  if (lower.includes("fog") || lower.includes("mist") || lower.includes("haze")) {
    return <CloudFog className="h-4 w-4 text-md-on-surface-variant" />;
  }
  if (lower.includes("partly")) return <CloudSun />;
  if (lower.includes("clear")) return <Sun className="h-4 w-4 text-md-amber" />;
  return <Cloud className="h-4 w-4 text-md-on-surface-variant" />;
}

const WIND_TONE: Record<WindSeverity, string> = {
  calm: "bg-md-ok-container text-md-on-ok-container",
  breezy: "bg-md-amber-container text-md-on-amber-container",
  strong: "bg-md-amber-container text-md-on-amber-container",
  severe: "bg-md-error-container text-md-on-error-container",
};

const WIND_TILE_BG: Record<WindSeverity, string> = {
  calm: "bg-md-surface-container-high",
  breezy: "bg-md-amber-container/60",
  strong: "bg-md-amber-container/80",
  severe: "bg-md-error-container/75",
};

export default function WeatherStrip({ weatherList, weatherError }: WeatherStripProps) {
  if (weatherList.length === 0 && !weatherError) {
    return null;
  }

  return (
    <section className="rounded-[24px] bg-md-surface-container p-4 sm:p-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium tracking-wide text-md-on-surface">
          Airport Weather
        </h3>
        <span className="text-xs text-md-on-surface-variant/75">Live</span>
      </div>

      {weatherError && weatherList.length === 0 ? (
        <p className="rounded-2xl bg-md-amber-container px-3.5 py-2.5 text-xs text-md-on-amber-container">
          {weatherError}
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          {weatherList.map((w) => {
            const code = w.iata ?? w.icao;
            const isPalanga = code === "PLQ" || w.icao === "EYPA";
            const city = isPalanga
              ? "Palanga / Klaipėda"
              : w.iata
                ? getAirport(w.iata)?.city
                : undefined;
            const hasWind = w.windSpeedMph !== null && w.windSpeedMph > 0;
            const hasGust = w.windGustMph !== null && w.windGustMph >= 20;

            const palangaWind = isPalanga
              ? assessPalangaWind({
                  windDirDeg: w.windDirDeg,
                  windSpeedKts: w.windSpeedKts,
                  windGustKts: w.windGustKts,
                })
              : null;

            const tileBg = palangaWind
              ? WIND_TILE_BG[palangaWind.severity]
              : w.isPoorWeather
                ? "bg-md-amber-container/60"
                : "bg-md-surface-container-high";

            return (
              <div key={w.icao} className={`rounded-[18px] px-3.5 py-3 ${tileBg}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-bold text-md-on-surface">{code}</span>
                      {city && (
                        <span className="truncate text-xs text-md-on-surface-variant">
                          {city}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-md-on-surface-variant">{w.condition}</p>
                  </div>
                  <div className="flex flex-col items-end gap-0.5">
                    <WeatherIcon condition={w.condition} />
                    <span className="text-sm font-bold text-md-on-surface tabular-nums">
                      {w.tempC !== null ? `${w.tempC}°C` : "—"}
                    </span>
                  </div>
                </div>

                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1.5 text-xs text-md-on-surface-variant tabular-nums">
                  <span className="inline-flex items-center gap-1">
                    <Wind className="h-3.5 w-3.5 shrink-0" />
                    {hasWind ? `${w.windSpeedMph} mph` : "Calm"}
                    {hasGust ? ` (gusts ${w.windGustMph})` : ""}
                  </span>
                  {palangaWind && (
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                        WIND_TONE[palangaWind.severity]
                      }`}
                    >
                      {palangaWind.severity}
                    </span>
                  )}
                </div>

                {palangaWind && (
                  <p className="mt-1.5 text-[11px] leading-snug text-md-on-surface-variant">
                    {palangaWind.directionLabel}
                    {palangaWind.crosswindMph !== null
                      ? ` · RWY crosswind ${palangaWind.crosswindMph} mph${
                          palangaWind.gustCrosswindMph !== null
                            ? ` (gusts ${palangaWind.gustCrosswindMph})`
                            : ""
                        }`
                      : ""}
                  </p>
                )}

                {!palangaWind && w.weatherWarning && (
                  <p className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-md-on-amber-container">
                    <AlertTriangle className="h-3 w-3 shrink-0" />
                    <span>{w.weatherWarning}</span>
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
