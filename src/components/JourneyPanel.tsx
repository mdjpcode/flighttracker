"use client";

import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  Plane,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  XCircle,
} from "lucide-react";
import { resolveAirport } from "@/lib/airports";
import type {
  AirportDisruption,
  ComputedLeg,
  ConnectionAssessment,
  ConnectionRiskLevel,
  Journey,
} from "@/lib/types";

interface JourneyPanelProps {
  journeys: Journey[];
  selectedJourneyId: string | null;
  onSelectJourney: (journeyId: string) => void;
  onDeleteJourney: (journeyId: string) => void;
  onRefreshJourney: () => void;
  isRefreshing: boolean;
  legs: ComputedLeg[];
  connections: ConnectionAssessment[];
  worstRisk: ConnectionAssessment | null;
  activeLegId: string;
  onSelectLeg: (legId: string) => void;
  onOpenAddModal: () => void;
  aviationStackConfigured?: boolean;
  flightsConfigured?: boolean;
  disruptions?: AirportDisruption[];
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
  if (level === "safe")
    return <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />;
  if (level === "tight")
    return <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />;
  if (level === "at_risk")
    return <ShieldAlert className="h-4 w-4 shrink-0 text-orange-400" />;
  return <XCircle className="h-4 w-4 shrink-0 text-rose-400" />;
}

function formatAirportTime(
  iso: string,
  timeZone?: string
): { time: string; date: string; tzLabel: string } {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return { time: "--:--", date: "", tzLabel: "UTC" };
  }

  const effectiveTz = timeZone || "UTC";
  try {
    const time = date.toLocaleTimeString("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: effectiveTz,
    });
    const dateStr = date.toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      timeZone: effectiveTz,
    });
    const tzParts = new Intl.DateTimeFormat("en-GB", {
      timeZone: effectiveTz,
      timeZoneName: "short",
    }).formatToParts(date);
    const tzLabel =
      tzParts.find((p) => p.type === "timeZoneName")?.value ?? effectiveTz;
    return { time, date: dateStr, tzLabel };
  } catch {
    return {
      time: date.toLocaleTimeString("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "UTC",
      }),
      date: date.toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        timeZone: "UTC",
      }),
      tzLabel: "UTC",
    };
  }
}

function formatDuration(minutes: number): string {
  const abs = Math.max(0, Math.round(minutes));
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function formatUpdatedAgo(iso?: string): string | null {
  if (!iso) return null;
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) return null;
  const diffSec = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (diffSec < 60) return "just now";
  const mins = Math.round(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  return `${Math.round(mins / 60)}h ago`;
}

export default function JourneyPanel({
  journeys,
  selectedJourneyId,
  onSelectJourney,
  onDeleteJourney,
  onRefreshJourney,
  isRefreshing,
  legs,
  connections,
  worstRisk,
  activeLegId,
  onSelectLeg,
  onOpenAddModal,
  aviationStackConfigured = true,
  flightsConfigured,
  disruptions = [],
}: JourneyPanelProps) {
  const isProviderConfigured = flightsConfigured ?? aviationStackConfigured;
  const currentJourney =
    journeys.find((j) => j.id === selectedJourneyId) ?? null;

  if (!currentJourney) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-slate-800 bg-slate-900/45 px-4 py-8 text-center">
        <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-sky-500/15 text-sky-400">
          <Plane className="h-5 w-5" />
        </div>
        <div>
          <h2 className="text-sm font-semibold text-white">
            No Live Journey Tracked
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-400">
            Add real flight numbers (e.g. BA117, U2801, AA1) via AviationStack or
            AirLabs to track an end-to-end trip and monitor connection risk live.
          </p>
        </div>
        {!isProviderConfigured && (
          <div className="w-full rounded-lg border border-amber-500/35 bg-amber-950/40 px-3 py-2 text-[11px] text-amber-200">
            Setup needed: add <span className="font-mono font-semibold">AVIATIONSTACK_API_KEY</span>{" "}
            or <span className="font-mono font-semibold">AIRLABS_API_KEY</span> in Vercel
            Environment Variables and redeploy.
          </div>
        )}
        <button
          type="button"
          id="btn-empty-new-journey"
          onClick={onOpenAddModal}
          className="mt-1 inline-flex items-center gap-1.5 rounded-xl bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400"
        >
          <Plus className="h-4 w-4" />
          Track Live Journey
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3.5">
      {/* Journey Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="truncate text-base font-semibold tracking-tight text-slate-50">
            {currentJourney.title}
          </h2>
          <p className="text-xs font-medium tracking-wide text-sky-400/90">
            {currentJourney.subtitle}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onRefreshJourney}
            disabled={isRefreshing}
            title="Refresh live flight status from AviationStack"
            aria-label="Refresh live flight status"
            className="inline-flex items-center justify-center rounded-lg border border-slate-700/80 bg-slate-800/70 p-1.5 text-slate-300 transition hover:border-sky-500/50 hover:text-white disabled:opacity-50"
          >
            {isRefreshing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={() => onDeleteJourney(currentJourney.id)}
            title="Remove this journey"
            aria-label="Remove this journey"
            className="inline-flex items-center justify-center rounded-lg border border-slate-700/80 bg-slate-800/70 p-1.5 text-slate-400 transition hover:border-rose-500/50 hover:text-rose-300"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            id="btn-new-journey"
            onClick={onOpenAddModal}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-800/70 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-sky-500/50 hover:bg-slate-800 hover:text-white"
          >
            <Plus className="h-3.5 w-3.5 text-sky-400" />
            New
          </button>
        </div>
      </div>

      {/* Saved Journey Pills */}
      {journeys.length > 1 && (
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
      )}

      {/* Active FAA NAS Status Alerts (US Airports) */}
      {disruptions.length > 0 && (
        <div className="flex flex-col gap-1.5">
          {disruptions.map((d, idx) => (
            <div
              key={`${d.airport}-${d.type}-${idx}`}
              className={`rounded-xl border px-3 py-2 text-xs ${
                d.type === "ground_stop" || (d.type === "closure" && !d.partialRestriction)
                  ? "border-rose-500/40 bg-rose-950/35 text-rose-200"
                  : "border-amber-500/35 bg-amber-950/30 text-amber-200"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-bold uppercase tracking-wide text-[11px]">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  {d.headline}
                </span>
                {d.avgDelayMinutes !== undefined && (
                  <span className="shrink-0 font-mono text-[10px] font-semibold tabular-nums">
                    avg {d.avgDelayMinutes}m{d.maxDelayMinutes ? ` / max ${d.maxDelayMinutes}m` : ""}
                  </span>
                )}
              </div>
              <p className="mt-1 text-[11px] leading-snug opacity-90">
                {d.reason}
                {d.endTimeText ? ` · Until ${d.endTimeText}` : ""}
              </p>
              <p className="mt-1 text-[9px] opacity-65">
                Source: FAA NAS Status (nasstatus.faa.gov)
              </p>
            </div>
          ))}
        </div>
      )}

      {/* Overall Connection Risk Summary */}
      {worstRisk && (
        <div
          className={`rounded-xl border p-3 transition ${
            RISK_STYLES[worstRisk.riskLevel].border
          }`}
        >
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
          <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
            {worstRisk.detail}
          </p>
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
          const originAirport = resolveAirport(leg.originIata, leg);
          const destAirport = resolveAirport(leg.destinationIata, leg);
          const dep = formatAirportTime(
            leg.estimatedDepartureUtc,
            leg.originTimezone ?? originAirport?.timezone
          );
          const arr = formatAirportTime(
            leg.estimatedArrivalUtc,
            leg.destinationTimezone ?? destAirport?.timezone
          );
          const updatedAgo = formatUpdatedAgo(leg.lastUpdatedUtc);
          const missingCoords = !originAirport || !destAirport;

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
                    {leg.status === "landed" && (
                      <span className="rounded-md bg-slate-700/70 px-1.5 py-0.5 text-[10px] font-semibold text-slate-200">
                        Landed
                      </span>
                    )}
                    {leg.status === "cancelled" && (
                      <span className="rounded-md bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-rose-300">
                        Cancelled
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

                {/* Local Airport Times, Dates & Gates */}
                <div className="mt-2 flex items-center justify-between text-xs tabular-nums">
                  <div>
                    <div className="font-semibold text-slate-100">
                      {leg.originIata} {dep.time}
                      <span className="ml-1 text-[10px] font-normal text-slate-500">
                        {dep.tzLabel}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {dep.date} · {leg.departureTerminal} · Gate {leg.departureGate}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-semibold text-slate-100">
                      {leg.destinationIata} {arr.time}
                      <span className="ml-1 text-[10px] font-normal text-slate-500">
                        {arr.tzLabel}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {arr.date} · {leg.arrivalTerminal} · Gate {leg.arrivalGate}
                    </div>
                  </div>
                </div>

                {missingCoords && (
                  <p className="mt-2 rounded-lg bg-amber-950/40 px-2 py-1 text-[10px] text-amber-300">
                    Airport coordinates unavailable for 3D map plotting.
                  </p>
                )}

                {/* Live Flight Progress Bar */}
                {leg.status === "in_flight" && (
                  <div className="mt-2.5">
                    <div className="relative h-1.5 w-full rounded-full bg-slate-800">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-sky-500 to-cyan-300"
                        style={{ width: `${Math.round(leg.progress * 100)}%` }}
                      />
                      <Plane
                        className="absolute top-1/2 h-3.5 w-3.5 -translate-y-1/2 rotate-45 text-cyan-200 drop-shadow"
                        style={{
                          left: `calc(${Math.round(leg.progress * 100)}% - 7px)`,
                        }}
                      />
                    </div>
                    <div className="mt-1 flex justify-between text-[10px] text-slate-400 tabular-nums">
                      <span>
                        {leg.airline} ·{" "}
                        {leg.livePosition
                          ? leg.livePosition.source === "adsb.lol"
                            ? "Live ADSB.lol"
                            : leg.livePosition.source === "airlabs"
                              ? "Live AirLabs"
                              : "Live GPS"
                          : "Schedule Est."}
                      </span>
                      <span>
                        {Math.round(leg.progress * 100)}% ·{" "}
                        {formatDuration(leg.durationMinutes * (1 - leg.progress))} left
                      </span>
                    </div>
                  </div>
                )}

                {updatedAgo && (
                  <div className="mt-1.5 flex items-center justify-between text-[10px] text-slate-500">
                    <span className="truncate">{leg.aircraft}</span>
                    <span>Updated {updatedAgo}</span>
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
                      {connection.airportChange
                        ? `${connection.airportIata} → ${connection.toAirportIata} Airport Transfer`
                        : `${connection.airportIata} Layover · ${connection.fromTerminal}${
                            connection.terminalChange ? ` → ${connection.toTerminal}` : ""
                          }`}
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
                    {!connection.airportChange && (
                      <>
                        <span>
                          Gate {connection.fromGate} → {connection.toGate}
                        </span>
                        <span>•</span>
                      </>
                    )}
                    <span>{connection.transferNote}</span>
                    {connection.isInternationalTransfer && (
                      <>
                        <span>•</span>
                        <span className="text-amber-300/90">
                          Customs & Immigration
                        </span>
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
