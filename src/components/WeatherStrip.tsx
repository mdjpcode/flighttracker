"use client";

import {
  AlertTriangle,
  Cloud,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  Sun,
  Wind,
} from "lucide-react";
import { getAirport } from "@/lib/airports";
import type { AirportWeather } from "@/lib/types";

interface WeatherStripProps {
  weatherList: AirportWeather[];
  weatherError?: string | null;
}

function WeatherIcon({ condition }: { condition: string }) {
  const lower = condition.toLowerCase();
  if (lower.includes("thunder")) return <CloudLightning className="h-4 w-4 text-amber-300" />;
  if (lower.includes("snow") || lower.includes("hail") || lower.includes("sleet")) {
    return <CloudSnow className="h-4 w-4 text-sky-200" />;
  }
  if (lower.includes("rain") || lower.includes("drizzle")) {
    return <CloudRain className="h-4 w-4 text-sky-400" />;
  }
  if (lower.includes("fog") || lower.includes("mist") || lower.includes("haze")) {
    return <CloudFog className="h-4 w-4 text-slate-300" />;
  }
  if (lower.includes("clear")) return <Sun className="h-4 w-4 text-amber-300" />;
  return <Cloud className="h-4 w-4 text-slate-300" />;
}

export default function WeatherStrip({ weatherList, weatherError }: WeatherStripProps) {
  if (weatherList.length === 0 && !weatherError) {
    return null;
  }

  return (
    <section className="rounded-2xl border border-slate-800/90 bg-slate-950/75 p-4 shadow-lg">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold tracking-wider text-slate-300 uppercase">
          Airport Weather
        </h3>
        <span className="text-[11px] text-slate-500">Live observations</span>
      </div>

      {weatherError && weatherList.length === 0 ? (
        <p className="rounded-xl border border-amber-500/25 bg-amber-950/30 px-3 py-2 text-xs text-amber-200">
          {weatherError}
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          {weatherList.map((w) => {
            const code = w.iata ?? w.icao;
            const city = w.iata ? getAirport(w.iata)?.city : undefined;
            const hasWind = w.windSpeedMph !== null && w.windSpeedMph > 0;
            const hasGust = w.windGustMph !== null && w.windGustMph >= 20;

            return (
              <div
                key={w.icao}
                className={`rounded-xl border px-3 py-2.5 ${
                  w.isPoorWeather
                    ? "border-amber-500/40 bg-amber-950/20"
                    : "border-slate-800/80 bg-slate-900/60"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-sm font-bold text-white">{code}</span>
                      {city && (
                        <span className="truncate text-xs text-slate-400">{city}</span>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-slate-300">{w.condition}</p>
                  </div>
                  <div className="flex flex-col items-end gap-0.5">
                    <WeatherIcon condition={w.condition} />
                    <span className="text-sm font-bold text-white tabular-nums">
                      {w.tempC !== null ? `${w.tempC}°C` : "—"}
                    </span>
                  </div>
                </div>

                <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-slate-400 tabular-nums">
                  <span className="inline-flex items-center gap-1">
                    <Wind className="h-3 w-3 shrink-0" />
                    {hasWind ? `${w.windSpeedMph} mph` : "Calm"}
                    {hasGust ? ` (gusts ${w.windGustMph})` : ""}
                  </span>
                </div>

                {w.weatherWarning && (
                  <p className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-amber-300">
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
