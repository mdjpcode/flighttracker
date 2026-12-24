"use client";

import { AlertTriangle, CheckCircle2, Compass, Wind } from "lucide-react";
import { assessPalangaWind, type WindSeverity } from "@/lib/weatherFormat";
import type { AirportWeather } from "@/lib/types";

interface KlaipedaWindCardProps {
  weather: AirportWeather;
}

const SEVERITY_STYLES: Record<
  WindSeverity,
  { border: string; badge: string; accent: string }
> = {
  calm: {
    border: "border-emerald-500/30 bg-emerald-950/15",
    badge: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
    accent: "text-emerald-300",
  },
  breezy: {
    border: "border-amber-500/35 bg-amber-950/20",
    badge: "bg-amber-500/15 text-amber-300 border-amber-500/30",
    accent: "text-amber-300",
  },
  strong: {
    border: "border-orange-500/40 bg-orange-950/25",
    badge: "bg-orange-500/20 text-orange-300 border-orange-500/35",
    accent: "text-orange-300",
  },
  severe: {
    border: "border-rose-500/45 bg-rose-950/30",
    badge: "bg-rose-500/20 text-rose-300 border-rose-500/35",
    accent: "text-rose-300",
  },
};

export default function KlaipedaWindCard({ weather }: KlaipedaWindCardProps) {
  const wind = assessPalangaWind({
    windDirDeg: weather.windDirDeg,
    windSpeedKts: weather.windSpeedKts,
    windGustKts: weather.windGustKts,
  });
  const styles = SEVERITY_STYLES[wind.severity];

  return (
    <section className={`rounded-2xl border p-4 shadow-lg ${styles.border}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2.5">
          {wind.severity === "calm" ? (
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
          ) : (
            <AlertTriangle className={`mt-0.5 h-5 w-5 shrink-0 ${styles.accent}`} />
          )}
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-white">
                Klaipėda / Palanga Wind (PLQ)
              </h3>
              <span
                className={`rounded-md border px-1.5 py-0.5 text-[10px] font-bold uppercase ${styles.badge}`}
              >
                {wind.severity}
              </span>
            </div>
            <p className={`mt-0.5 text-xs font-semibold ${styles.accent}`}>
              {wind.headline}
            </p>
            <p className="mt-0.5 text-[11px] leading-relaxed text-slate-300">
              {wind.detail}
            </p>
          </div>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <WindStat
          icon={<Wind className="h-3.5 w-3.5 text-sky-400" />}
          label="Wind speed"
          value={
            weather.windSpeedMph !== null
              ? `${weather.windSpeedMph} mph`
              : "Calm"
          }
          sub={
            weather.windSpeedKts !== null ? `${weather.windSpeedKts} kt` : undefined
          }
        />
        <WindStat
          label="Gusts"
          value={
            weather.windGustMph !== null
              ? `${weather.windGustMph} mph`
              : "None reported"
          }
          sub={
            weather.windGustKts !== null ? `${weather.windGustKts} kt` : undefined
          }
        />
        <WindStat
          icon={<Compass className="h-3.5 w-3.5 text-slate-400" />}
          label="Direction"
          value={wind.directionLabel}
          sub={wind.isOnshoreCrosswind ? "Off Baltic Sea" : undefined}
        />
        <WindStat
          label="Crosswind (RWY 01/19)"
          value={
            wind.crosswindMph !== null ? `${wind.crosswindMph} mph` : "—"
          }
          sub={
            wind.gustCrosswindMph !== null
              ? `gusts ${wind.gustCrosswindMph} mph`
              : wind.crosswindKts !== null
                ? `${wind.crosswindKts} kt`
                : undefined
          }
        />
      </div>

      <p className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400">
        <span>
          {weather.condition}
          {weather.tempC !== null ? ` · ${weather.tempC}°C` : ""}
        </span>
        <span>General guide — airlines set actual landing limits</span>
      </p>
    </section>
  );
}

function WindStat({
  icon,
  label,
  value,
  sub,
}: {
  icon?: React.ReactNode;
  label: string;
  value: string;
  sub?: string;
}) {
  return (
    <div className="rounded-xl border border-slate-800/80 bg-slate-950/60 px-2.5 py-2">
      <div className="flex items-center gap-1 text-[10px] font-medium text-slate-400">
        {icon}
        <span className="truncate">{label}</span>
      </div>
      <div className="mt-0.5 text-xs font-bold text-white tabular-nums sm:text-sm">
        {value}
      </div>
      {sub && <div className="text-[10px] text-slate-400 tabular-nums">{sub}</div>}
    </div>
  );
}
