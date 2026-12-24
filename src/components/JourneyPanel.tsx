"use client";

import { useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Globe,
  Loader2,
  Plane,
  PlaneLanding,
  Plus,
  RefreshCw,
  Share2,
  ShieldAlert,
  Trash2,
  XCircle,
} from "lucide-react";
import { resolveAirport } from "@/lib/airports";
import { formatMinutesCompact } from "@/lib/connectionRisk";
import type {
  AircraftEnrichment,
  AirportWeather,
  ComputedLeg,
  ConnectionAssessment,
  ConnectionRiskLevel,
  InboundAircraftStatus,
  Journey,
  LivePositionSource,
} from "@/lib/types";
import AircraftDetailsCard from "./AircraftDetailsCard";
import JourneySetupForm from "./JourneySetupForm";
import KlaipedaWindCard from "./KlaipedaWindCard";
import TransferGuideCard from "./TransferGuideCard";
import WeatherStrip from "./WeatherStrip";

interface JourneyPanelProps {
  journeys: Journey[];
  selectedJourneyId: string | null;
  onSelectJourney: (journeyId: string) => void;
  onCreateJourney: (journey: Journey) => void;
  onDeleteJourney: (journeyId: string) => void;
  onShareJourney: () => void;
  shareCopied?: boolean;
  onToggleSeparateTickets: (journeyId: string, separateTickets: boolean) => void;
  onRefreshJourney: () => void;
  isRefreshing: boolean;
  legs: ComputedLeg[];
  connections: ConnectionAssessment[];
  worstRisk: ConnectionAssessment | null;
  activeLegId: string;
  onSelectLeg: (legId: string) => void;
  onOpenAddModal: (presetId?: string | null) => void;
  onOpenGlobe: () => void;
  flightsConfigured?: boolean;
  initialLookupFlights?: [string, string];
  weatherList: AirportWeather[];
  weatherError?: string | null;
  inboundByLegId: Record<string, InboundAircraftStatus | undefined>;
  inboundLoadingLegIds: Set<string>;
  enrichmentByLegId: Record<string, AircraftEnrichment | null>;
  enrichmentLoadingLegId: string | null;
  checkedStepsByConnection: Record<string, string[]>;
  onToggleChecklistStep: (connectionKey: string, stepId: string) => void;
}

const RISK_STYLES: Record<
  ConnectionRiskLevel,
  { border: string; bar: string; text: string }
> = {
  safe: {
    border: "border-emerald-500/35 bg-emerald-950/25",
    bar: "bg-emerald-400",
    text: "text-emerald-300",
  },
  tight: {
    border: "border-amber-500/40 bg-amber-950/25",
    bar: "bg-amber-400",
    text: "text-amber-300",
  },
  at_risk: {
    border: "border-orange-500/45 bg-orange-950/30",
    bar: "bg-orange-400",
    text: "text-orange-300",
  },
  missed: {
    border: "border-rose-500/45 bg-rose-950/30",
    bar: "bg-rose-500",
    text: "text-rose-300",
  },
  cancelled: {
    border: "border-rose-500/50 bg-rose-950/35",
    bar: "bg-rose-500",
    text: "text-rose-200",
  },
};

function RiskIcon({ level }: { level: ConnectionRiskLevel }) {
  if (level === "safe") {
    return <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-400" />;
  }
  if (level === "tight") {
    return <AlertTriangle className="h-5 w-5 shrink-0 text-amber-400" />;
  }
  if (level === "at_risk") {
    return <ShieldAlert className="h-5 w-5 shrink-0 text-orange-400" />;
  }
  return <XCircle className="h-5 w-5 shrink-0 text-rose-400" />;
}

function InboundAircraftStrip({
  status,
  loading,
}: {
  status?: InboundAircraftStatus;
  loading: boolean;
}) {
  if (loading && !status) {
    return (
      <div className="mt-3 flex items-center gap-2 rounded-xl border border-slate-800/80 bg-slate-950/60 px-3 py-2 text-xs text-slate-400">
        <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
        <span>Checking if the plane has arrived…</span>
      </div>
    );
  }

  if (!status) return null;

  const styleMap: Record<
    InboundAircraftStatus["state"],
    { box: string; icon: React.ReactNode; heading: string }
  > = {
    at_origin: {
      box: "border-emerald-500/35 bg-emerald-950/25",
      icon: <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />,
      heading: "text-emerald-300",
    },
    approaching: {
      box: "border-sky-500/35 bg-sky-950/25",
      icon: <PlaneLanding className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />,
      heading: "text-sky-200",
    },
    elsewhere: {
      box: "border-amber-500/40 bg-amber-950/25",
      icon: <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />,
      heading: "text-amber-300",
    },
    unavailable: {
      box: "border-slate-800/90 bg-slate-950/55",
      icon: <PlaneLanding className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />,
      heading: "text-slate-300",
    },
  };

  const s = styleMap[status.state];

  return (
    <div className={`mt-3 flex items-start gap-2.5 rounded-xl border px-3 py-2.5 ${s.box}`}>
      {s.icon}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <span className={`text-xs font-semibold ${s.heading}`}>
            {status.headline}
          </span>
          {status.source && (
            <span className="text-[10px] font-medium text-slate-500">
              via {status.source === "adsb.lol" ? "ADSB.lol" : "AirLabs"}
            </span>
          )}
        </div>
        <p className="mt-0.5 text-[11px] leading-snug text-slate-400">
          {status.detail}
        </p>
      </div>
    </div>
  );
}

export function formatAirportTime(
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

function formatLiveSource(source?: LivePositionSource): string {
  if (source === "adsb.lol") return "Live GPS · ADSB.lol";
  if (source === "airlabs") return "Live GPS · AirLabs";
  if (source === "aviationstack") return "Live GPS";
  return "Schedule est.";
}

function RouteStrip({
  legs,
  connections,
  onOpenGlobe,
}: {
  legs: ComputedLeg[];
  connections: ConnectionAssessment[];
  onOpenGlobe: () => void;
}) {
  if (legs.length === 0) return null;

  const nodes: Array<{
    code: string;
    city: string;
    sublabel?: string;
    isHub: boolean;
    legAfter?: ComputedLeg;
    isGroundTransfer?: boolean;
  }> = [];

  legs.forEach((leg, i) => {
    const origin = resolveAirport(leg.originIata, leg);
    const dest = resolveAirport(leg.destinationIata, leg);
    if (i === 0) {
      nodes.push({
        code: leg.originIata,
        city: origin?.city ?? leg.originIata,
        isHub: false,
        legAfter: leg,
      });
    } else if (legs[i - 1].destinationIata !== leg.originIata) {
      nodes.push({
        code: leg.originIata,
        city: origin?.city ?? leg.originIata,
        isHub: true,
        legAfter: leg,
      });
    }

    const conn = connections[i];
    const nextLeg = legs[i + 1];
    const hasAirportGap = Boolean(nextLeg && nextLeg.originIata !== leg.destinationIata);
    nodes.push({
      code: leg.destinationIata,
      city: dest?.city ?? leg.destinationIata,
      sublabel: conn ? `${formatMinutesCompact(conn.effectiveBufferMinutes)}` : undefined,
      isHub: i < legs.length - 1,
      legAfter: hasAirportGap ? undefined : nextLeg,
      isGroundTransfer: hasAirportGap,
    });
  });

  return (
    <div className="rounded-2xl border border-slate-800/90 bg-slate-950/75 px-4 py-3.5 shadow-lg">
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-1 items-center">
          {nodes.map((node, idx) => {
            const legAfter = node.legAfter;
            const progress = legAfter ? Math.round(legAfter.progress * 100) : 0;
            const isActiveFlight = legAfter?.status === "in_flight";
            const isCompleted = legAfter?.status === "landed";

            return (
              <div
                key={`${node.code}-${idx}`}
                className={`flex items-center ${idx < nodes.length - 1 ? "flex-1" : ""}`}
              >
                <div className="flex shrink-0 flex-col items-center">
                  <div
                    className={`flex h-7 w-7 items-center justify-center rounded-full border text-[10px] font-bold ${
                      node.isHub
                        ? "border-sky-400/60 bg-sky-500/20 text-sky-200"
                        : "border-slate-700 bg-slate-900 text-white"
                    }`}
                  >
                    {node.code}
                  </div>
                  <span className="mt-1 text-[10px] font-medium text-slate-400">
                    {node.city}
                  </span>
                  {node.sublabel && (
                    <span className="text-[9px] font-semibold text-sky-300 tabular-nums">
                      {node.sublabel} stop
                    </span>
                  )}
                </div>

                {idx < nodes.length - 1 && (
                  <div
                    className={`relative mx-2 mb-5 h-1 flex-1 rounded-full ${
                      node.isGroundTransfer
                        ? "border-t-2 border-dashed border-amber-500/50 bg-transparent"
                        : "bg-slate-800"
                    }`}
                  >
                    {!node.isGroundTransfer && (
                      <div
                        className={`h-full rounded-full ${
                          isCompleted
                            ? "bg-emerald-400"
                            : isActiveFlight
                              ? "bg-gradient-to-r from-sky-500 to-cyan-300"
                              : "bg-slate-700"
                        }`}
                        style={{
                          width: `${isCompleted ? 100 : isActiveFlight ? Math.max(8, progress) : 0}%`,
                        }}
                      />
                    )}
                    {isActiveFlight && (
                      <Plane
                        className="absolute top-1/2 h-3.5 w-3.5 -translate-y-1/2 rotate-45 text-cyan-200 drop-shadow"
                        style={{
                          left: `calc(${Math.max(6, Math.min(94, progress))}% - 7px)`,
                        }}
                      />
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onOpenGlobe}
          className="ml-2 inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-900/90 px-3 py-2 text-xs font-medium text-slate-200 transition hover:border-sky-500/50 hover:text-white"
        >
          <Globe className="h-3.5 w-3.5 text-sky-400" />
          <span className="hidden sm:inline">3D Globe</span>
        </button>
      </div>
    </div>
  );
}

export default function JourneyPanel({
  journeys,
  selectedJourneyId,
  onSelectJourney,
  onCreateJourney,
  onDeleteJourney,
  onShareJourney,
  shareCopied = false,
  onToggleSeparateTickets,
  onRefreshJourney,
  isRefreshing,
  legs,
  connections,
  worstRisk,
  activeLegId,
  onSelectLeg,
  onOpenAddModal,
  onOpenGlobe,
  flightsConfigured = true,
  initialLookupFlights,
  weatherList,
  weatherError,
  inboundByLegId,
  inboundLoadingLegIds,
  enrichmentByLegId,
  enrichmentLoadingLegId,
  checkedStepsByConnection,
  onToggleChecklistStep,
}: JourneyPanelProps) {
  const [expandedAircraftLegIds, setExpandedAircraftLegIds] = useState<Set<string>>(
    () => new Set()
  );

  const currentJourney =
    journeys.find((j) => j.id === selectedJourneyId) ?? null;

  function toggleAircraftDetails(legId: string) {
    setExpandedAircraftLegIds((prev) => {
      const next = new Set(prev);
      if (next.has(legId)) next.delete(legId);
      else next.add(legId);
      return next;
    });
  }

  if (!currentJourney) {
    return (
      <div className="mx-auto max-w-md py-6 sm:py-12">
        <div className="rounded-3xl border border-slate-800/90 bg-slate-950/75 p-6 shadow-xl sm:p-7">
          <div className="mb-5 text-center">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-sky-500/15 text-sky-400">
              <Plane className="h-5 w-5" />
            </div>
            <h2 className="mt-3 text-xl font-semibold tracking-tight text-white">
              Track your journey
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Manchester ↔ Palanga via Amsterdam or Copenhagen
            </p>
          </div>

          <JourneySetupForm
            key={initialLookupFlights?.join("|") ?? "default"}
            onCreate={onCreateJourney}
            flightsConfigured={flightsConfigured}
            initialFlights={initialLookupFlights}
          />
        </div>
      </div>
    );
  }

  const palangaWeather =
    weatherList.find((w) => w.iata === "PLQ" || w.icao === "EYPA") ?? null;
  const otherWeather = weatherList.filter(
    (w) => w.iata !== "PLQ" && w.icao !== "EYPA"
  );

  return (
    <div className="flex flex-col gap-4">
      {/* Journey Header & Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="truncate text-lg font-semibold tracking-tight text-white">
            {currentJourney.title}
          </h2>
          <p className="text-xs font-medium tracking-wide text-sky-400">
            {currentJourney.subtitle}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onShareJourney}
            title="Copy shareable link to send flight details"
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
              shareCopied
                ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-300"
                : "border-sky-500/45 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25"
            }`}
          >
            {shareCopied ? (
              <>
                <Check className="h-3.5 w-3.5" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Share2 className="h-3.5 w-3.5" />
                <span>Share</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onRefreshJourney}
            disabled={isRefreshing}
            title="Refresh flights, inbound plane, and wind"
            aria-label="Refresh flights"
            className="inline-flex items-center justify-center rounded-xl border border-slate-700/80 bg-slate-900/90 p-2 text-slate-200 transition hover:border-sky-500/50 hover:text-white disabled:opacity-50"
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
            title="Remove this trip"
            aria-label="Remove this trip"
            className="inline-flex items-center justify-center rounded-xl border border-slate-700/80 bg-slate-900/90 p-2 text-slate-400 transition hover:border-rose-500/50 hover:text-rose-300"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            id="btn-new-journey"
            onClick={() => onOpenAddModal(null)}
            className="inline-flex items-center gap-1 rounded-xl bg-sky-500 px-3 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400"
          >
            <Plus className="h-3.5 w-3.5" />
            New
          </button>
        </div>
      </div>

      {/* Saved Trip Switcher */}
      {journeys.length > 1 && (
        <div className="flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]">
          {journeys.map((journey) => {
            const active = journey.id === selectedJourneyId;
            return (
              <button
                key={journey.id}
                type="button"
                onClick={() => onSelectJourney(journey.id)}
                className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? "border-sky-400/60 bg-sky-500/20 text-sky-100"
                    : "border-slate-800 bg-slate-900/70 text-slate-400 hover:border-slate-700 hover:text-slate-200"
                }`}
              >
                {journey.title}
              </button>
            );
          })}
        </div>
      )}

      {/* Hero Connection Verdict Card */}
      {worstRisk && (
        <div
          className={`rounded-2xl border p-4 shadow-lg transition sm:p-5 ${
            RISK_STYLES[worstRisk.riskLevel].border
          }`}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <RiskIcon level={worstRisk.riskLevel} />
                <span
                  className={`text-sm font-bold tracking-wide uppercase sm:text-base ${
                    RISK_STYLES[worstRisk.riskLevel].text
                  }`}
                >
                  {worstRisk.headline}
                </span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-200 sm:text-sm">
                {worstRisk.detail}
              </p>
            </div>

            <div className="shrink-0 rounded-xl border border-slate-800/80 bg-slate-950/75 p-1">
              <div className="grid grid-cols-2 gap-1 text-[11px] font-semibold">
                <button
                  type="button"
                  onClick={() => onToggleSeparateTickets(currentJourney.id, false)}
                  className={`rounded-lg px-2.5 py-1 transition ${
                    !currentJourney.separateTickets
                      ? "bg-sky-500/20 text-sky-200"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  Single ticket
                </button>
                <button
                  type="button"
                  onClick={() => onToggleSeparateTickets(currentJourney.id, true)}
                  className={`rounded-lg px-2.5 py-1 transition ${
                    currentJourney.separateTickets
                      ? "bg-amber-500/20 text-amber-200"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  Separate
                </button>
              </div>
            </div>
          </div>

          <div className="mt-3.5">
            <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-[11px] font-medium text-slate-300 tabular-nums">
              <span>
                Available:{" "}
                <strong>{formatMinutesCompact(worstRisk.effectiveBufferMinutes)}</strong>
              </span>
              <span>
                Recommended min:{" "}
                <strong>{formatMinutesCompact(worstRisk.minimumConnectionMinutes)}</strong>
                <span className="ml-1.5 text-slate-400">
                  ({worstRisk.baseMctMinutes}m base
                  {worstRisk.borderExtraMinutes > 0
                    ? ` + ${worstRisk.borderExtraMinutes}m border`
                    : ""}
                  {worstRisk.securityExtraMinutes > 0
                    ? ` + ${worstRisk.securityExtraMinutes}m security`
                    : ""}
                  {worstRisk.separateTicketExtraMinutes > 0
                    ? ` + ${worstRisk.separateTicketExtraMinutes}m bags/re-check`
                    : ""}
                  )
                </span>
              </span>
            </div>
            <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-950/90">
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
                          Math.max(1, worstRisk.minimumConnectionMinutes * 1.4)) *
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

      {/* Prominent Klaipėda / Palanga Wind Card (always featured!) */}
      {palangaWeather && <KlaipedaWindCard weather={palangaWeather} />}

      {/* Lightweight Route Strip + Optional 3D Globe Launch */}
      <RouteStrip legs={legs} connections={connections} onOpenGlobe={onOpenGlobe} />

      {/* Multi-Leg Flight Cards + Transfer Guide Between Legs */}
      <div className="flex flex-col gap-3">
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
          const isAircraftOpen = expandedAircraftLegIds.has(leg.id);
          const enrichment = enrichmentByLegId[leg.id] ?? null;
          const enrichmentLoading = enrichmentLoadingLegId === leg.id;
          const showInboundCheck =
            leg.status === "scheduled" ||
            leg.status === "boarding" ||
            leg.status === "delayed";
          const connectionKey = connection
            ? `${currentJourney.id}:${connection.fromLegId}->${connection.toLegId}`
            : "";

          return (
            <div key={leg.id} className="flex flex-col gap-3">
              <div
                onClick={() => onSelectLeg(leg.id)}
                className={`cursor-pointer rounded-2xl border p-4 shadow-md transition ${
                  isActive
                    ? "border-sky-500/50 bg-slate-900/85"
                    : "border-slate-800/90 bg-slate-950/75 hover:border-slate-700"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold tracking-wider text-slate-300 uppercase">
                      Flight {idx + 1}
                    </span>
                    <span className="text-sm font-bold text-white">
                      {leg.flightNumber}
                    </span>
                    <span className="text-xs text-slate-400">{leg.airline}</span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {leg.status === "in_flight" && (
                      <span className="rounded-md bg-sky-500/20 px-2 py-0.5 text-[11px] font-semibold text-sky-300">
                        In flight
                      </span>
                    )}
                    {leg.status === "boarding" && (
                      <span className="rounded-md bg-cyan-500/20 px-2 py-0.5 text-[11px] font-semibold text-cyan-200">
                        Boarding
                      </span>
                    )}
                    {leg.status === "landed" && (
                      <span className="rounded-md bg-slate-700/70 px-2 py-0.5 text-[11px] font-semibold text-slate-200">
                        Landed
                      </span>
                    )}
                    {leg.status === "cancelled" && (
                      <span className="rounded-md bg-rose-500/20 px-2 py-0.5 text-[11px] font-semibold text-rose-300">
                        Cancelled
                      </span>
                    )}
                    {leg.effectiveDelayMinutes > 0 ? (
                      <span className="rounded-md bg-amber-500/20 px-2 py-0.5 text-[11px] font-semibold text-amber-300 tabular-nums">
                        +{leg.effectiveDelayMinutes}m late
                      </span>
                    ) : leg.status !== "cancelled" ? (
                      <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                        On time
                      </span>
                    ) : null}
                  </div>
                </div>

                {/* Big Scannable Local Times */}
                <div className="mt-3 grid grid-cols-[1fr_auto_1fr] items-center gap-3 tabular-nums">
                  <div>
                    <div className="text-xs font-medium text-slate-400">
                      {originAirport?.city ?? leg.originIata} ({leg.originIata})
                    </div>
                    <div className="mt-0.5 text-xl font-bold text-white sm:text-2xl">
                      {dep.time}
                      <span className="ml-1 text-[11px] font-normal text-slate-400">
                        {dep.tzLabel}
                      </span>
                    </div>
                    <div className="text-xs text-slate-400">
                      {dep.date} · {leg.departureTerminal} · Gate {leg.departureGate}
                    </div>
                  </div>

                  <div className="flex flex-col items-center gap-0.5 text-slate-500">
                    <span className="text-[10px] font-medium tabular-nums">
                      {formatMinutesCompact(leg.durationMinutes)}
                    </span>
                    <ArrowRight className="h-4 w-4 text-sky-400" />
                  </div>

                  <div className="text-right">
                    <div className="text-xs font-medium text-slate-400">
                      {destAirport?.city ?? leg.destinationIata} ({leg.destinationIata})
                    </div>
                    <div className="mt-0.5 text-xl font-bold text-white sm:text-2xl">
                      {arr.time}
                      <span className="ml-1 text-[11px] font-normal text-slate-400">
                        {arr.tzLabel}
                      </span>
                    </div>
                    <div className="text-xs text-slate-400">
                      {arr.date} · {leg.arrivalTerminal} · Gate {leg.arrivalGate}
                    </div>
                  </div>
                </div>

                {/* Critical Pre-Departure Check: Has the incoming aircraft arrived? */}
                {showInboundCheck && (
                  <InboundAircraftStrip
                    status={inboundByLegId[leg.id]}
                    loading={inboundLoadingLegIds.has(leg.id)}
                  />
                )}

                {/* In-Flight Progress Bar */}
                {leg.status === "in_flight" && (
                  <div className="mt-3.5">
                    <div className="relative h-2 w-full rounded-full bg-slate-800">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-sky-500 to-cyan-300"
                        style={{ width: `${Math.round(leg.progress * 100)}%` }}
                      />
                    </div>
                    <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-400 tabular-nums">
                      <span
                        className={
                          leg.livePosition ? "font-medium text-emerald-300" : ""
                        }
                      >
                        {formatLiveSource(leg.livePosition?.source)}
                      </span>
                      <span>
                        {Math.round(leg.progress * 100)}% ·{" "}
                        {formatMinutesCompact(leg.durationMinutes * (1 - leg.progress))}{" "}
                        left
                      </span>
                    </div>
                  </div>
                )}

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/70 pt-2.5 text-[11px] text-slate-400">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectLeg(leg.id);
                      toggleAircraftDetails(leg.id);
                    }}
                    className="inline-flex items-center gap-1.5 font-medium text-slate-300 transition hover:text-sky-300"
                  >
                    <Camera className="h-3.5 w-3.5 text-sky-400" />
                    <span>Aircraft & photo</span>
                    {isAircraftOpen ? (
                      <ChevronUp className="h-3 w-3" />
                    ) : (
                      <ChevronDown className="h-3 w-3" />
                    )}
                  </button>
                  <div className="flex items-center gap-2">
                    <span className="truncate">{leg.aircraft}</span>
                    {updatedAgo && <span>· Updated {updatedAgo}</span>}
                  </div>
                </div>

                {isAircraftOpen && (
                  <div className="mt-2.5" onClick={(e) => e.stopPropagation()}>
                    <AircraftDetailsCard
                      enrichment={enrichment}
                      loading={enrichmentLoading}
                      aircraftFallback={leg.aircraft}
                      registrationFallback={leg.registration}
                    />
                  </div>
                )}
              </div>

              {connection && (
                <TransferGuideCard
                  connection={connection}
                  checkedStepIds={checkedStepsByConnection[connectionKey] ?? []}
                  onToggleStep={(stepId) => onToggleChecklistStep(connectionKey, stepId)}
                />
              )}
            </div>
          );
        })}
      </div>

      {/* Weather for other airports in the trip (MAN, AMS, CPH) */}
      {(otherWeather.length > 0 || (weatherError && !palangaWeather)) && (
        <WeatherStrip weatherList={otherWeather} weatherError={weatherError} />
      )}
    </div>
  );
}
