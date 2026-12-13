"use client";

import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Plane,
  Plus,
  RotateCcw,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import type {
  ComputedLeg,
  ConnectionAssessment,
  ConnectionRiskLevel,
  Journey,
} from "@/lib/types";

interface JourneyPanelProps {
  journeys: Journey[];
  selectedJourneyId: string;
  onSelectJourney: (journeyId: string) => void;
  legs: ComputedLeg[];
  connections: ConnectionAssessment[];
  worstRisk: ConnectionAssessment | null;
  activeLegId: string;
  onSelectLeg: (legId: string) => void;
  simulatedDelays: Record<string, number>;
  onChangeSimulatedDelay: (legId: string, minutes: number) => void;
  onResetDelays: () => void;
  onOpenCustomModal: () => void;
}

const RISK_STYLES: Record<
  ConnectionRiskLevel,
  { badge: string; border: string; bar: string; text: string }
> = {
  safe: {
    badge: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
    border: "border-emerald-500/25 bg-emerald-950/25",
    bar: "bg-emerald-400",
    text: "text-emerald-300",
  },
  tight: {
    badge: "bg-amber-500/15 text-amber-300 border-amber-500/30",
    border: "border-amber-500/30 bg-amber-950/25",
    bar: "bg-amber-400",
    text: "text-amber-300",
  },
  at_risk: {
    badge: "bg-orange-500/20 text-orange-300 border-orange-500/35",
    border: "border-orange-500/35 bg-orange-950/30",
    bar: "bg-orange-400",
    text: "text-orange-300",
  },
  missed: {
    badge: "bg-rose-500/20 text-rose-300 border-rose-500/35",
    border: "border-rose-500/35 bg-rose-950/30",
    bar: "bg-rose-500",
    text: "text-rose-300",
  },
  cancelled: {
    badge: "bg-rose-500/25 text-rose-200 border-rose-500/40",
    border: "border-rose-500/40 bg-rose-950/35",
    bar: "bg-rose-500",
    text: "text-rose-200",
  },
};

function RiskIcon({ level }: { level: ConnectionRiskLevel }) {
  if (level === "safe") return <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />;
  if (level === "tight") return <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />;
  if (level === "at_risk") return <ShieldAlert className="h-4 w-4 text-orange-400 shrink-0" />;
  return <XCircle className="h-4 w-4 text-rose-400 shrink-0" />;
}

function formatUtcTime(iso: string): string {
  const date = new Date(iso);
  return date.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  });
}

function formatDuration(minutes: number): string {
  const abs = Math.max(0, Math.round(minutes));
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export default function JourneyPanel({
  journeys,
  selectedJourneyId,
  onSelectJourney,
  legs,
  connections,
  worstRisk,
  activeLegId,
  onSelectLeg,
  simulatedDelays,
  onChangeSimulatedDelay,
  onResetDelays,
  onOpenCustomModal,
}: JourneyPanelProps) {
  const currentJourney =
    journeys.find((j) => j.id === selectedJourneyId) ?? journeys[0];
  const hasSimDelays = Object.values(simulatedDelays).some((v) => v !== 0);

  return (
    <div className="flex flex-col gap-3.5">
      {/* Journey Selector Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-base font-semibold tracking-tight text-slate-50">
              {currentJourney.title}
            </h2>
          </div>
          <p className="text-xs font-medium tracking-wide text-sky-400/90">
            {currentJourney.subtitle}
          </p>
        </div>
        <button
          type="button"
          id="btn-new-journey"
          onClick={onOpenCustomModal}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-800/70 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-sky-500/50 hover:bg-slate-800 hover:text-white"
        >
          <Plus className="h-3.5 w-3.5 text-sky-400" />
          New Trip
        </button>
      </div>

      {/* Journey Preset Pills */}
      <div className="flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]">
        {journeys.map((journey) => {
          const active = journey.id === selectedJourneyId;
          return (
            <button
              key={journey.id}
              type="button"
              onClick={() => onSelectJourney(journey.id)}
              className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                active
                  ? "border-sky-400/60 bg-sky-500/20 text-sky-200"
                  : "border-slate-800 bg-slate-900/60 text-slate-400 hover:border-slate-700 hover:text-slate-200"
              }`}
            >
              {journey.travelerName} · {journey.legs[0]?.originIata}→
              {journey.legs[journey.legs.length - 1]?.destinationIata}
            </button>
          );
        })}
      </div>

      {/* Overall Connection Risk Summary */}
      {worstRisk && (
        <div
          className={`rounded-xl border p-3 transition ${
            RISK_STYLES[worstRisk.riskLevel].border
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <RiskIcon level={worstRisk.riskLevel} />
              <span
                className={`text-xs font-bold tracking-wider uppercase ${
                  RISK_STYLES[worstRisk.riskLevel].text
                }`}
              >
                {worstRisk.headline}
              </span>
            </div>
            {hasSimDelays && (
              <button
                type="button"
                onClick={onResetDelays}
                className="inline-flex items-center gap-1 rounded-md bg-slate-900/70 px-1.5 py-0.5 text-[10px] font-medium text-slate-300 hover:text-white"
                title="Reset simulated delays"
              >
                <RotateCcw className="h-3 w-3" />
                Reset
              </button>
            )}
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
            {worstRisk.detail}
          </p>
          {/* Buffer progress bar vs MCT */}
          <div className="mt-2.5">
            <div className="flex justify-between text-[10px] font-medium text-slate-400 tabular-nums">
              <span>Buffer: {worstRisk.effectiveBufferMinutes}m</span>
              <span>Min Required: {worstRisk.minimumConnectionMinutes}m</span>
            </div>
            <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-900/90">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  RISK_STYLES[worstRisk.riskLevel].bar
                }`}
                style={{
                  width: `${Math.min(
                    100,
                    Math.max(
                      6,
                      Math.round(
                        (Math.max(0, worstRisk.effectiveBufferMinutes) /
                          Math.max(1, worstRisk.minimumConnectionMinutes * 1.5)) *
                          100
                      )
                    )
                  )}%`,
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Multi-Leg Timeline */}
      <div className="flex flex-col gap-2.5">
        {legs.map((leg, idx) => {
          const isActive = leg.id === activeLegId;
          const connection = connections[idx];
          const simExtra = simulatedDelays[leg.id] ?? 0;

          return (
            <div key={leg.id} className="flex flex-col gap-2">
              <div
                role="button"
                tabIndex={0}
                onClick={() => onSelectLeg(leg.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") onSelectLeg(leg.id);
                }}
                className={`cursor-pointer rounded-xl border p-3 transition ${
                  isActive
                    ? "border-sky-500/50 bg-slate-900/90 shadow-lg shadow-sky-950/30"
                    : "border-slate-800/90 bg-slate-900/55 hover:border-slate-700"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                      Leg {idx + 1}
                    </span>
                    <span className="text-sm font-semibold text-white">
                      {leg.flightNumber}
                    </span>
                    <span className="text-xs text-slate-400">
                      {leg.originIata} <ArrowRight className="inline h-3 w-3" />{" "}
                      {leg.destinationIata}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {leg.status === "in_flight" && (
                      <span className="rounded-md bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300">
                        In Flight
                      </span>
                    )}
                    {leg.effectiveDelayMinutes > 0 ? (
                      <span className="rounded-md bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 tabular-nums">
                        +{leg.effectiveDelayMinutes}m late
                      </span>
                    ) : (
                      <span className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                        On Time
                      </span>
                    )}
                  </div>
                </div>

                {/* Times & Gates */}
                <div className="mt-2 flex items-center justify-between text-xs tabular-nums">
                  <div>
                    <div className="font-semibold text-slate-100">
                      {leg.originIata} {formatUtcTime(leg.estimatedDepartureUtc)}
                      <span className="ml-1 text-[10px] font-normal text-slate-500">
                        UTC
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {leg.departureTerminal} · Gate {leg.departureGate}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-semibold text-slate-100">
                      {leg.destinationIata} {formatUtcTime(leg.estimatedArrivalUtc)}
                      <span className="ml-1 text-[10px] font-normal text-slate-500">
                        UTC
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {leg.arrivalTerminal} · Gate {leg.arrivalGate}
                    </div>
                  </div>
                </div>

                {/* Flight Progress Bar */}
                {leg.status === "in_flight" && (
                  <div className="mt-2.5">
                    <div className="relative h-1.5 w-full rounded-full bg-slate-800">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-sky-500 to-cyan-300"
                        style={{ width: `${Math.round(leg.baseProgress * 100)}%` }}
                      />
                      <Plane
                        className="absolute top-1/2 h-3.5 w-3.5 -translate-y-1/2 rotate-45 text-cyan-200 drop-shadow"
                        style={{
                          left: `calc(${Math.round(leg.baseProgress * 100)}% - 7px)`,
                        }}
                      />
                    </div>
                    <div className="mt-1 flex justify-between text-[10px] text-slate-400 tabular-nums">
                      <span>{leg.aircraft}</span>
                      <span>
                        {Math.round(leg.baseProgress * 100)}% ·{" "}
                        {formatDuration(leg.durationMinutes * (1 - leg.baseProgress))} left
                      </span>
                    </div>
                  </div>
                )}

                {/* Delay Simulator Slider (for inbound legs with a following connection) */}
                {connection && (
                  <div
                    className="mt-3 rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-2"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="flex items-center justify-between text-[10px] font-medium text-slate-400">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3 text-sky-400" />
                        Simulate inbound delay
                      </span>
                      <span className="font-mono text-slate-200 tabular-nums">
                        {simExtra >= 0 ? `+${simExtra}m` : `${simExtra}m`}
                      </span>
                    </div>
                    <input
                      type="range"
                      aria-label={`Simulate delay for ${leg.flightNumber}`}
                      min={-15}
                      max={120}
                      step={5}
                      value={simExtra}
                      onChange={(e) =>
                        onChangeSimulatedDelay(leg.id, Number(e.target.value))
                      }
                      className="mt-1.5 h-1.5 w-full cursor-pointer accent-sky-400"
                    />
                  </div>
                )}
              </div>

              {/* Layover Connector Card */}
              {connection && (
                <div
                  className={`mx-1 rounded-xl border border-dashed px-3 py-2 text-xs ${
                    RISK_STYLES[connection.riskLevel].border
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-200">
                      {connection.airportIata} Layover · {connection.fromTerminal}
                      {connection.terminalChange ? ` → ${connection.toTerminal}` : ""}
                    </span>
                    <span
                      className={`rounded-md border px-1.5 py-0.5 text-[10px] font-bold uppercase tabular-nums ${
                        RISK_STYLES[connection.riskLevel].badge
                      }`}
                    >
                      {connection.effectiveBufferMinutes}m
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-400">
                    <span>
                      Gate {connection.fromGate} → {connection.toGate}
                    </span>
                    <span>•</span>
                    <span>{connection.transferNote}</span>
                    {connection.isInternationalTransfer && (
                      <>
                        <span>•</span>
                        <span className="text-amber-300/90">Customs & Immigration</span>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
