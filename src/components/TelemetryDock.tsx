"use client";

import {
  Cloud,
  Compass,
  Gauge,
  Mountain,
  Navigation,
  Radio,
  TrendingUp,
  Wind,
  X,
} from "lucide-react";
import { headingToCompass } from "@/lib/flightMath";
import type {
  AirportWeather,
  ComputedLeg,
  FlightTelemetry,
  LiveAircraft,
} from "@/lib/types";

interface TelemetryDockProps {
  activeLeg: ComputedLeg | null;
  telemetry: FlightTelemetry | null;
  weatherList: AirportWeather[];
  weatherError?: string | null;
  selectedLiveAircraft: LiveAircraft | null;
  onClearLiveAircraft: () => void;
  compact?: boolean;
}

function AltitudeSparkline({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const maxVal = Math.max(...values, 42000);
  const width = 220;
  const height = 38;

  const points = values
    .map((val, i) => {
      const x = (i / (values.length - 1)) * width;
      const y = height - (val / maxVal) * (height - 6) - 3;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  const last = values[values.length - 1];
  const lastY = height - (last / maxVal) * (height - 6) - 3;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="h-9 w-full overflow-visible"
      aria-label="Altitude profile chart"
    >
      <defs>
        <linearGradient id="altFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.32" />
          <stop offset="100%" stopColor="#38bdf8" stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={`0,${height} ${points} ${width},${height}`} fill="url(#altFill)" />
      <polyline
        fill="none"
        stroke="#38bdf8"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points}
      />
      <circle cx={width} cy={lastY} r="3.5" fill="#e0f2fe" stroke="#38bdf8" strokeWidth="1.5" />
    </svg>
  );
}

const FLT_CAT_BADGE: Record<AirportWeather["flightCategory"], string> = {
  VFR: "bg-emerald-500/20 text-emerald-300",
  MVFR: "bg-sky-500/20 text-sky-300",
  IFR: "bg-amber-500/20 text-amber-300",
  LIFR: "bg-rose-500/20 text-rose-300",
};

export default function TelemetryDock({
  activeLeg,
  telemetry,
  weatherList,
  weatherError,
  selectedLiveAircraft,
  onClearLiveAircraft,
  compact = false,
}: TelemetryDockProps) {
  if (selectedLiveAircraft) {
    return (
      <div className="rounded-2xl border border-amber-500/35 bg-slate-950/88 p-4 shadow-2xl backdrop-blur-xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Radio className="h-4 w-4 text-amber-400" />
            <span className="text-sm font-bold text-white">
              {selectedLiveAircraft.callsign}
            </span>
            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
              LIVE ADS-B
            </span>
          </div>
          <button
            type="button"
            onClick={onClearLiveAircraft}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
            aria-label="Close live aircraft details"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="mt-1 text-xs text-slate-400">
          ICAO24: <span className="font-mono text-slate-200">{selectedLiveAircraft.icao24}</span> ·{" "}
          {selectedLiveAircraft.originCountry}
        </p>
        <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <MetricCell
            label="Altitude"
            value={`${selectedLiveAircraft.altitudeFt.toLocaleString()} ft`}
            accent="text-amber-300"
          />
          <MetricCell
            label="Ground Speed"
            value={`${selectedLiveAircraft.groundSpeedKts} kts`}
          />
          <MetricCell
            label="Heading"
            value={`${selectedLiveAircraft.headingDeg}° ${headingToCompass(
              selectedLiveAircraft.headingDeg
            )}`}
          />
          <MetricCell
            label="Vertical Rate"
            value={`${selectedLiveAircraft.verticalRateFpm >= 0 ? "+" : ""}${
              selectedLiveAircraft.verticalRateFpm
            } fpm`}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {activeLeg && telemetry && (
        <div className="rounded-2xl border border-slate-800/90 bg-slate-950/85 p-3.5 shadow-2xl backdrop-blur-xl">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="text-xs font-bold tracking-wide text-sky-300">
                {activeLeg.flightNumber}
              </span>
              <span
                className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-bold uppercase ${
                  telemetry.isLivePosition
                    ? "bg-emerald-500/20 text-emerald-300"
                    : "bg-slate-800 text-slate-300"
                }`}
              >
                {telemetry.isLivePosition ? "Live GPS" : "Schedule Est."}
              </span>
              <span className="truncate text-xs text-slate-400">
                {activeLeg.aircraft} · {activeLeg.registration}
              </span>
            </div>
            <span className="shrink-0 font-mono text-[11px] text-slate-400 tabular-nums">
              {telemetry.remainingNm.toLocaleString()} NM left
            </span>
          </div>

          <div
            className={`mt-3 grid gap-2 ${
              compact ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-4"
            }`}
          >
            <MetricCell
              icon={<Mountain className="h-3.5 w-3.5 text-sky-400" />}
              label="Altitude"
              value={`${telemetry.altitudeFt.toLocaleString()} ft`}
              accent="text-sky-300"
            />
            <MetricCell
              icon={<Gauge className="h-3.5 w-3.5 text-cyan-400" />}
              label="Ground Speed"
              value={`${telemetry.groundSpeedKts} kts`}
            />
            <MetricCell
              icon={<Compass className="h-3.5 w-3.5 text-slate-400" />}
              label="Heading"
              value={`${telemetry.headingDeg}° ${headingToCompass(telemetry.headingDeg)}`}
            />
            <MetricCell
              icon={<TrendingUp className="h-3.5 w-3.5 text-emerald-400" />}
              label="Vertical Rate"
              value={`${telemetry.verticalRateFpm >= 0 ? "+" : ""}${
                telemetry.verticalRateFpm
              } fpm`}
              accent={
                telemetry.verticalRateFpm === 0 ? "text-emerald-300" : "text-slate-100"
              }
            />
          </div>

          {/* Altitude Sparkline */}
          <div className="mt-3 rounded-xl border border-slate-800/80 bg-slate-900/60 px-3 py-2">
            <div className="flex items-center justify-between text-[10px] font-medium tracking-wider text-slate-400 uppercase">
              <span className="inline-flex items-center gap-1">
                <Navigation className="h-3 w-3 text-sky-400" />
                Altitude Profile
              </span>
              <span className="font-mono text-sky-300 tabular-nums">
                FL{Math.round(telemetry.altitudeFt / 100)}
              </span>
            </div>
            <div className="mt-1">
              <AltitudeSparkline values={telemetry.altitudeProfile} />
            </div>
          </div>
        </div>
      )}

      {/* Live Airport METAR Strip */}
      {(weatherList.length > 0 || weatherError) && (
        <div className="rounded-2xl border border-slate-800/90 bg-slate-950/85 p-3 shadow-xl backdrop-blur-xl">
          <div className="mb-2 flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-slate-300 uppercase">
              <Cloud className="h-3.5 w-3.5 text-sky-400" />
              Live Airport Weather (METAR)
            </span>
            <span className="text-[10px] text-slate-500">NOAA Aviation Weather</span>
          </div>

          {weatherError && weatherList.length === 0 ? (
            <p className="rounded-lg border border-amber-500/25 bg-amber-950/30 px-2.5 py-2 text-[11px] text-amber-200">
              {weatherError}
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {weatherList.map((w) => (
                <div
                  key={w.icao}
                  title={w.rawMetar}
                  className="rounded-xl border border-slate-800/80 bg-slate-900/65 px-2.5 py-2"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-white">
                      {w.iata ?? w.icao}
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                        FLT_CAT_BADGE[w.flightCategory]
                      }`}
                    >
                      {w.flightCategory}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-xs text-slate-300 tabular-nums">
                    <span>{w.tempC !== null ? `${w.tempC}°C` : "—"}</span>
                    <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                      <Wind className="h-3 w-3" />
                      {w.windSpeedKts !== null ? `${w.windSpeedKts} kt` : "Calm"}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-[10px] text-slate-400">
                    {w.condition}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function MetricCell({
  icon,
  label,
  value,
  accent = "text-white",
}: {
  icon?: React.ReactNode;
  label: string;
  value: string;
  accent?: string;
}) {
  return (
    <div className="rounded-xl border border-slate-800/80 bg-slate-900/65 px-2.5 py-2">
      <div className="flex items-center gap-1 text-[10px] font-medium tracking-wider text-slate-400 uppercase">
        {icon}
        <span>{label}</span>
      </div>
      <div className={`mt-1 text-sm font-bold tabular-nums ${accent}`}>{value}</div>
    </div>
  );
}
