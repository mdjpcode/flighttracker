"use client";

import TransferEstimate from "./TransferEstimate";
import { useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Footprints,
  Globe,
  Link2,
  Loader2,
  Luggage,
  MessageCircle,
  Plane,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  XCircle,
} from "lucide-react";
import { resolveAirport } from "@/lib/airports";
import { formatMinutesCompact } from "@/lib/connectionRisk";
import { CPH_MAP_URL, isKnownGate } from "@/lib/cphTransfer";
import {
  buildOfficialCheckLinks,
  detectJourneyDateWarning,
} from "@/lib/officialLinks";
import { getJourneyRefreshStatus } from "@/lib/refreshStatus";
import type {
  AircraftEnrichment,
  AirportWeather,
  ComputedLeg,
  ConnectionAssessment,
  ConnectionRiskLevel,
  CphTransferInfo,
  InboundAircraftStatus,
  Journey,
  LivePositionSource,
} from "@/lib/types";
import { buildWhatsAppSummaryText, buildWhatsAppUrl } from "@/lib/whatsappSummary";
import AircraftDetailsCard from "./AircraftDetailsCard";
import InboundAircraftCard from "./InboundAircraftCard";
import JourneySetupForm from "./JourneySetupForm";
import WeatherStrip from "./WeatherStrip";

interface JourneyPanelProps {
  journeys: Journey[];
  selectedJourneyId: string | null;
  onSelectJourney: (journeyId: string) => void;
  onCreateJourney: (journey: Journey) => void;
  onDeleteJourney: (journeyId: string) => void;
  onShareJourney: () => void;
  shareCopied?: boolean;
  onRefreshJourney: () => void;
  isRefreshing: boolean;
  nowMs: number;
  isOffline?: boolean;
  legs: ComputedLeg[];
  worstRisk: ConnectionAssessment | null;
  activeLegId: string;
  onSelectLeg: (legId: string) => void;
  onOpenAddModal: (presetId?: string | null) => void;
  onOpenGlobe: () => void;
  flightsConfigured?: boolean;
  initialLookupFlights?: [string, string];
  initialLookupDate?: string;
  weatherList: AirportWeather[];
  weatherError?: string | null;
  inboundByLegId: Record<string, InboundAircraftStatus | undefined>;
  inboundLoadingLegIds: Set<string>;
  inboundErrorByLegId: Record<string, string | null | undefined>;
  onCheckInbound: (legId: string) => void;
  onSaveManualTail: (legId: string, registration: string | null) => void;
  enrichmentByLegId: Record<string, AircraftEnrichment | null>;
  enrichmentLoadingLegId: string | null;
  cphTransfer?: CphTransferInfo | null;
  cphTransferLoading?: boolean;
  cphTransferError?: string | null;
  onRefreshCphTransfer?: () => void;
}

const BUFFER_CARD_STYLE: Record<ConnectionRiskLevel, string> = {
  safe: "bg-md-ok-container text-md-on-ok-container",
  tight: "bg-md-amber-container text-md-on-amber-container",
  at_risk: "bg-md-error-container text-md-on-error-container",
  missed: "bg-md-error-container text-md-on-error-container",
  cancelled: "bg-md-error-container text-md-on-error-container",
};

function BufferIcon({ level }: { level: ConnectionRiskLevel }) {
  if (level === "safe") {
    return <CheckCircle2 className="h-10 w-10 shrink-0 text-md-ok" />;
  }
  if (level === "tight") {
    return <AlertTriangle className="h-10 w-10 shrink-0 text-md-amber" />;
  }
  return <XCircle className="h-10 w-10 shrink-0 text-md-error" />;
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

function formatUpdatedAgo(iso: string | undefined, nowMs: number): string | null {
  if (!iso) return null;
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) return null;
  const diffSec = Math.max(0, Math.round((nowMs - ms) / 1000));
  if (diffSec < 60) return "just now";
  const mins = Math.round(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  return `${Math.round(mins / 60)}h ago`;
}

function formatWaitRange(
  fromMinutes: number | null,
  toMinutes: number | null
): string | null {
  if (fromMinutes === null && toMinutes === null) return null;
  if (fromMinutes !== null && toMinutes !== null && fromMinutes !== toMinutes) {
    return `${fromMinutes}–${toMinutes} min`;
  }
  return `${fromMinutes ?? toMinutes} min`;
}

function formatLiveSource(source?: LivePositionSource): string {
  if (source === "adsb.lol") return "Live GPS · ADSB.lol";
  if (source === "airlabs") return "Live GPS · AirLabs";
  if (source === "aviationstack") return "Live GPS";
  return "Schedule est.";
}

function RouteStrip({
  legs,
  onOpenGlobe,
}: {
  legs: ComputedLeg[];
  onOpenGlobe: () => void;
}) {
  if (legs.length === 0) return null;

  const nodes: Array<{
    code: string;
    city: string;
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

    const nextLeg = legs[i + 1];
    const hasAirportGap = Boolean(nextLeg && nextLeg.originIata !== leg.destinationIata);
    nodes.push({
      code: leg.destinationIata,
      city: dest?.city ?? leg.destinationIata,
      isHub: i < legs.length - 1,
      legAfter: hasAirportGap ? undefined : nextLeg,
      isGroundTransfer: hasAirportGap,
    });
  });

  return (
    <div className="rounded-[24px] bg-md-surface-container px-4 py-3.5">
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
                    className={`flex h-8 w-8 items-center justify-center rounded-full text-[10px] font-bold ${
                      node.isHub
                        ? "bg-md-primary-container text-md-on-primary-container"
                        : "bg-md-surface-container-highest text-md-on-surface"
                    }`}
                  >
                    {node.code}
                  </div>
                  <span className="mt-1 text-[10px] text-md-on-surface-variant">
                    {node.city}
                  </span>
                </div>

                {idx < nodes.length - 1 && (
                  <div
                    className={`relative mx-2 mb-4 h-1 flex-1 rounded-full ${
                      node.isGroundTransfer
                        ? "border-t-2 border-dashed border-md-amber/60 bg-transparent"
                        : "bg-md-surface-container-highest"
                    }`}
                  >
                    {!node.isGroundTransfer && (
                      <div
                        className={`h-full rounded-full ${
                          isCompleted
                            ? "bg-md-ok"
                            : isActiveFlight
                              ? "bg-md-primary"
                              : "bg-md-outline-variant"
                        }`}
                        style={{
                          width: `${isCompleted ? 100 : isActiveFlight ? Math.max(8, progress) : 0}%`,
                        }}
                      />
                    )}
                    {isActiveFlight && (
                      <Plane
                        className="absolute top-1/2 h-3.5 w-3.5 -translate-y-1/2 rotate-45 text-md-primary"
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
          className="ml-2 inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full bg-md-secondary-container px-3.5 text-xs font-medium text-md-on-secondary-container transition hover:brightness-110"
        >
          <Globe className="h-3.5 w-3.5" />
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
  onRefreshJourney,
  isRefreshing,
  nowMs,
  isOffline = false,
  legs,
  worstRisk,
  activeLegId,
  onSelectLeg,
  onOpenAddModal,
  onOpenGlobe,
  flightsConfigured = true,
  initialLookupFlights,
  initialLookupDate,
  weatherList,
  weatherError,
  inboundByLegId,
  inboundLoadingLegIds,
  inboundErrorByLegId,
  onCheckInbound,
  onSaveManualTail,
  enrichmentByLegId,
  enrichmentLoadingLegId,
  cphTransfer = null,
  cphTransferLoading = false,
  cphTransferError = null,
  onRefreshCphTransfer,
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
        <div className="rounded-[28px] bg-md-surface-container p-6 sm:p-7">
          <div className="mb-6 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-md-primary-container text-md-on-primary-container">
              <Plane className="h-6 w-6" />
            </div>
            <h2 className="mt-3.5 text-2xl font-medium tracking-tight text-md-on-surface">
              Track your journey
            </h2>
            <p className="mt-1 text-xs text-md-on-surface-variant">
              Manchester ↔ Palanga via Amsterdam or Copenhagen
            </p>
          </div>

          <JourneySetupForm
            key={`${initialLookupFlights?.join("|") ?? "default"}|${initialLookupDate ?? ""}`}
            onCreate={onCreateJourney}
            flightsConfigured={flightsConfigured}
            initialFlights={initialLookupFlights}
            initialTravelDate={initialLookupDate}
          />
        </div>
      </div>
    );
  }

  const outbound = legs.find(leg => leg.id === worstRisk?.toLegId);
  const refreshStatus = getJourneyRefreshStatus(legs, nowMs);
  const dateWarning = detectJourneyDateWarning(legs);
  const whatsappSummary = buildWhatsAppSummaryText(legs, worstRisk, { nowMs });
  const whatsappUrl = whatsappSummary ? buildWhatsAppUrl(whatsappSummary) : null;
  const lastUpdatedTitle = refreshStatus.lastUpdatedUtc
    ? `Oldest leg synced at ${new Date(refreshStatus.lastUpdatedUtc).toISOString()}`
    : undefined;
  const displayTravelDate = currentJourney.travelDate ?? legs[0]?.flightDate;

  return (
    <div className="flex flex-col gap-4">
      {/* Journey Header & M3 Pill Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="truncate text-xl font-medium tracking-tight text-md-on-surface">
            {currentJourney.title}
          </h2>
          <p className="text-xs font-medium text-md-primary tabular-nums">
            {currentJourney.subtitle}
            {displayTravelDate ? ` · ${displayTravelDate}` : ""}
          </p>
        </div>

        <div className="flex flex-wrap shrink-0 items-center gap-1.5">
          {whatsappUrl && (
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              title={whatsappSummary}
              aria-label="Open WhatsApp status summary"
              className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-[#113d27] px-3.5 text-xs font-medium text-[#8ef5b8] ring-1 ring-[#25d366]/35 transition hover:brightness-110"
            >
              <MessageCircle className="h-3.5 w-3.5" />
              <span>WhatsApp</span>
            </a>
          )}

          <button
            type="button"
            onClick={onShareJourney}
            title="Copy shareable link"
            className={`inline-flex min-h-10 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium transition ${
              shareCopied
                ? "bg-md-ok-container text-md-on-ok-container"
                : "bg-md-primary-container text-md-on-primary-container hover:brightness-110"
            }`}
          >
            {shareCopied ? (
              <>
                <Check className="h-3.5 w-3.5" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Link2 className="h-3.5 w-3.5" />
                <span>Copy link</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => onDeleteJourney(currentJourney.id)}
            title="Remove this trip"
            aria-label="Remove this trip"
            className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-md-surface-container-high text-md-on-surface-variant transition hover:bg-md-error-container hover:text-md-on-error-container"
          >
            <Trash2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            id="btn-new-journey"
            onClick={() => onOpenAddModal(null)}
            className="inline-flex min-h-10 items-center gap-1 rounded-full bg-md-primary px-3.5 text-xs font-medium text-md-on-primary transition hover:brightness-105"
          >
            <Plus className="h-4 w-4" />
            <span>New</span>
          </button>
        </div>
      </div>

      {/* Last Update Status & Prominent Refresh Bar (turns red after 20 min) */}
      <div
        role="status"
        aria-live="polite"
        className={`flex items-center justify-between gap-3 rounded-2xl px-4 py-2.5 transition ${
          refreshStatus.isStale
            ? "bg-md-error-container text-md-on-error-container ring-1 ring-md-error/60"
            : "bg-md-surface-container text-md-on-surface-variant"
        }`}
      >
        <div
          className="flex min-w-0 items-center gap-2 text-xs font-medium tabular-nums"
          title={lastUpdatedTitle}
        >
          {refreshStatus.isStale ? (
            <AlertTriangle className="h-4 w-4 shrink-0 text-md-error" />
          ) : (
            <Clock className="h-4 w-4 shrink-0 opacity-75" />
          )}
          <div className="min-w-0 leading-snug">
            <span className={refreshStatus.isStale ? "font-semibold" : ""}>
              {refreshStatus.label}
            </span>
            {refreshStatus.isStale && (
              <span className="block text-[11px] opacity-90 sm:ml-1.5 sm:inline">
                <span className="hidden sm:inline">· </span>Refresh recommended
              </span>
            )}
            {isOffline && !refreshStatus.isStale && (
              <span className="ml-1.5 text-[11px] text-md-amber">· Offline</span>
            )}
          </div>
        </div>

        <button
          type="button"
          id="btn-refresh-flights"
          onClick={onRefreshJourney}
          disabled={isRefreshing}
          aria-label={
            refreshStatus.isStale
              ? "Refresh flights — last update is over 20 minutes old"
              : "Refresh flights"
          }
          className={`inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full px-4 text-xs font-semibold transition disabled:opacity-60 ${
            refreshStatus.isStale
              ? "bg-[#d93025] text-white shadow-sm hover:bg-[#c5221f]"
              : "bg-md-primary text-md-on-primary hover:brightness-105"
          }`}
        >
          {isRefreshing ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <RefreshCw className="h-4 w-4" />
          )}
          <span>{isRefreshing ? "Refreshing…" : "Refresh"}</span>
        </button>
      </div>

      {/* Saved Trip Switcher */}
      {journeys.length > 1 && (
        <div className="flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]">
          {[false, true].map(completed => {
            const group = journeys.filter(j => j.legs.every(l => l.status === "landed") === completed);
            if (!group.length) return null;
            return <div key={String(completed)} className="flex items-center gap-2">
              <span className="text-xs">{completed ? "Archive" : "Trips"}</span>
              {group.map((journey) => {
                const active = journey.id === selectedJourneyId;
                return (
                  <button
                    key={journey.id}
                    type="button"
                    onClick={() => onSelectJourney(journey.id)}
                    className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                      active
                        ? "bg-md-primary-container text-md-on-primary-container"
                        : "bg-md-surface-container text-md-on-surface-variant hover:bg-md-surface-container-high"
                    }`}
                  >
                    {journey.title}
                  </button>
                );
              })}
            </div>;
          })}
        </div>
      )}

      {/* Date Mismatch Warning (guards against cross-day lookup mismatches) */}
      {dateWarning && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-2xl bg-md-amber-container px-4 py-3 text-xs font-medium text-md-on-amber-container"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-md-amber" />
          <span className="leading-snug">{dateWarning}</span>
        </div>
      )}

      {/* Hero Transfer Buffer Card (simple number: <45 red, 45-70 amber, >=71 green) */}
      {worstRisk && (
        <section
          className={`rounded-[28px] px-6 py-5 sm:py-6 ${
            BUFFER_CARD_STYLE[worstRisk.riskLevel]
          }`}
        >
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-xs font-medium tracking-wider uppercase opacity-80">
                Transfer buffer · {worstRisk.airportIata} {worstRisk.airportChange && `→ ${worstRisk.toAirportIata} · allow for ground travel`}
              </p>
              <p className="mt-1 text-5xl font-bold tracking-tight tabular-nums sm:text-6xl">
                {worstRisk.headline}
              </p>
            </div>
            <BufferIcon level={worstRisk.riskLevel} />
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-current/15 pt-3 text-xs font-medium tabular-nums">
            <span className="opacity-80">Arr gate</span>
            <span className="text-sm font-bold">{worstRisk.fromGate || "TBD"}</span>
            <ArrowRight className="h-3.5 w-3.5 opacity-60" />
            <span className="opacity-80">Dep gate</span>
            <span className="text-sm font-bold">{worstRisk.toGate || "TBD"}</span>
          </div>

          {!worstRisk.airportChange && worstRisk.airportIata === "CPH" && (
            <div className="mt-2.5 border-t border-current/10 pt-2.5 text-xs">
              {!(isKnownGate(worstRisk.fromGate) && isKnownGate(worstRisk.toGate)) ? (
                <p className="text-[11px] opacity-75">
                  Walk &amp; passport wait times load once both gates are known.
                </p>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 tabular-nums">
                      <span
                        className="inline-flex items-center gap-1.5 font-medium"
                        title={cphTransfer?.walkNote ?? "Estimated CPH pier-to-pier walk"}
                      >
                        <Footprints className="h-3.5 w-3.5 shrink-0 opacity-80" />
                        {cphTransferLoading && !cphTransfer ? (
                          <span className="opacity-80">Checking walk &amp; passport…</span>
                        ) : cphTransfer && cphTransfer.walkMinutes !== null ? (
                          <span>
                            {cphTransfer.walkMinutes === 0
                              ? "0 min (same gate)"
                              : `~${cphTransfer.walkMinutes} min walk est.`}
                          </span>
                        ) : cphTransfer ? (
                          <span className="opacity-80">Walk time unavailable</span>
                        ) : (
                          <span className="opacity-80">Walk time pending</span>
                        )}
                      </span>

                      {cphTransfer?.requiresPassportControl && (
                        <span
                          className="inline-flex items-center gap-1.5 font-medium"
                          title={
                            cphTransfer.passportControl.error ??
                            cphTransfer.passportControl.locationName ??
                            "Passport control wait time"
                          }
                        >
                          <ShieldCheck className="h-3.5 w-3.5 shrink-0 opacity-80" />
                          {cphTransfer.passportControl.status === "live" ? (
                            <span>
                              Passport{" "}
                              {formatWaitRange(
                                cphTransfer.passportControl.minMinutes,
                                cphTransfer.passportControl.maxMinutes
                              ) ?? "open"}
                              {cphTransfer.passportControl.stale ? " (cached)" : ""}
                              {formatUpdatedAgo(cphTransfer.passportControl.updatedAtUtc, nowMs)
                                ? ` · ${formatUpdatedAgo(cphTransfer.passportControl.updatedAtUtc, nowMs)}`
                                : ""}
                            </span>
                          ) : cphTransfer.passportControl.status === "estimated" ? (
                            <span>
                              Passport est.{" "}
                              {formatWaitRange(
                                cphTransfer.passportControl.minMinutes,
                                cphTransfer.passportControl.maxMinutes
                              ) ?? "2–8 min"}
                            </span>
                          ) : cphTransfer.passportControl.status === "unconfigured" ? (
                            <span className="opacity-80">
                              Passport wait: set CPH_API_KEY
                            </span>
                          ) : (
                            <span className="opacity-80">
                              Passport wait unavailable
                            </span>
                          )}
                        </span>
                      )}

                      {cphTransfer?.security?.status === "live" && (
                        <span
                          className="inline-flex items-center gap-1.5 font-medium"
                          title={
                            cphTransfer.security.error ??
                            cphTransfer.security.locationName ??
                            "Live CPH Security wait time"
                          }
                        >
                          <ShieldCheck className="h-3.5 w-3.5 shrink-0 opacity-80" />
                          <span>
                            Security{" "}
                            {formatWaitRange(
                              cphTransfer.security.minMinutes,
                              cphTransfer.security.maxMinutes
                            ) ?? "open"}
                            {cphTransfer.security.stale ? " (cached)" : ""}
                            {formatUpdatedAgo(cphTransfer.security.updatedAtUtc, nowMs)
                              ? ` · ${formatUpdatedAgo(cphTransfer.security.updatedAtUtc, nowMs)}`
                              : ""}
                          </span>
                        </span>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {onRefreshCphTransfer && (
                        <button
                          type="button"
                          onClick={onRefreshCphTransfer}
                          disabled={cphTransferLoading}
                          aria-label="Refresh CPH walk and passport control times"
                          className="inline-flex items-center gap-1 rounded-full bg-current/10 px-2.5 py-1 text-[11px] font-medium transition hover:bg-current/15 disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`h-3 w-3 ${cphTransferLoading ? "animate-spin" : ""}`}
                          />
                          <span>Refresh</span>
                        </button>
                      )}
                      <a
                        href={cphTransfer?.mapUrl ?? CPH_MAP_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-full bg-current/10 px-2.5 py-1 text-[11px] font-medium transition hover:bg-current/15"
                      >
                        <span>CPH map</span>
                        <ExternalLink className="h-3 w-3 opacity-80" />
                      </a>
                    </div>
                  </div>

                  {cphTransfer?.passportControl.status === "live" &&
                    cphTransfer.passportControl.queues.length > 1 && (
                      <p className="mt-1.5 text-[11px] opacity-80 tabular-nums">
                        {cphTransfer.passportControl.queues
                          .map((q) => {
                            const range =
                              formatWaitRange(q.fromMinutes, q.toMinutes) ??
                              (q.waitMinutes !== null ? `${q.waitMinutes} min` : q.message ?? "—");
                            return `${q.name}: ${range}`;
                          })
                          .join(" · ")}
                      </p>
                    )}

                  {cphTransfer?.security?.status === "live" &&
                    cphTransfer.security.queues.length > 1 && (
                      <p className="mt-1.5 text-[11px] opacity-80 tabular-nums">
                        {cphTransfer.security.queues
                          .map((q) => {
                            const range =
                              formatWaitRange(q.fromMinutes, q.toMinutes) ??
                              (q.waitMinutes !== null ? `${q.waitMinutes} min` : q.message ?? "—");
                            return `${q.name}: ${range}`;
                          })
                          .join(" · ")}
                      </p>
                    )}

                  {cphTransferError && (
                    <p className="mt-1.5 text-[11px] font-medium opacity-90">
                      {cphTransferError}
                    </p>
                  )}
                </>
              )}
            </div>
          )}
          {outbound && <TransferEstimate key={outbound.id} connection={worstRisk}
            outbound={outbound} nowMs={nowMs} cph={cphTransferError ? null : cphTransfer} />}
        </section>
      )}

      {/* Compact Route Strip */}
      <RouteStrip legs={legs} onOpenGlobe={onOpenGlobe} />

      {/* Multi-Leg Flight Cards */}
      <div className="flex flex-col gap-3">
        {legs.map((leg, idx) => {
          const isActive = leg.id === activeLegId;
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
          const updatedAgo = formatUpdatedAgo(leg.lastUpdatedUtc, nowMs);
          const isFinalLeg = idx === legs.length - 1;
          const showBaggageBelt =
            Boolean(leg.arrivalBaggage) || isFinalLeg || leg.status === "landed";
          const isAircraftOpen = expandedAircraftLegIds.has(leg.id);
          const enrichment = enrichmentByLegId[leg.id] ?? null;
          const enrichmentLoading = enrichmentLoadingLegId === leg.id;
          const showInboundCheck =
            leg.status === "scheduled" ||
            leg.status === "boarding" ||
            leg.status === "delayed";

          return (
            <div
              key={leg.id}
              onClick={() => onSelectLeg(leg.id)}
              className={`cursor-pointer rounded-[24px] p-4 transition sm:p-5 ${
                isActive
                  ? "bg-md-surface-container-high ring-1 ring-md-primary/40"
                  : "bg-md-surface-container hover:bg-md-surface-container-high"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-md-secondary-container px-2.5 py-0.5 text-[10px] font-medium text-md-on-secondary-container">
                    Flight {idx + 1}
                  </span>
                  <span className="text-sm font-bold text-md-on-surface">
                    {leg.flightNumber}
                  </span>
                  <span className="text-xs text-md-on-surface-variant">
                    {leg.airline}
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  {leg.status === "in_flight" && (
                    <span className="rounded-full bg-md-primary-container px-2.5 py-0.5 text-[11px] font-medium text-md-on-primary-container">
                      In flight
                    </span>
                  )}
                  {leg.status === "boarding" && (
                    <span className="rounded-full bg-md-primary-container px-2.5 py-0.5 text-[11px] font-medium text-md-on-primary-container">
                      Boarding
                    </span>
                  )}
                  {leg.status === "landed" && (
                    <span className="rounded-full bg-md-surface-container-highest px-2.5 py-0.5 text-[11px] font-medium text-md-on-surface">
                      Landed
                    </span>
                  )}
                  {leg.status === "cancelled" && (
                    <span className="rounded-full bg-md-error-container px-2.5 py-0.5 text-[11px] font-medium text-md-on-error-container">
                      Cancelled
                    </span>
                  )}
                  {["diverted", "incident"].includes(leg.status) || (leg.status === "delayed" && !leg.effectiveDelayMinutes) ? (
                    <strong role="alert" className="text-md-error uppercase">{leg.status}</strong>
                  ) : leg.effectiveDelayMinutes > 0 ? (
                    <span className="rounded-full bg-md-amber-container px-2.5 py-0.5 text-[11px] font-medium text-md-on-amber-container tabular-nums">
                      +{leg.effectiveDelayMinutes}m late
                    </span>
                  ) : leg.status !== "cancelled" ? (
                    <span className="rounded-full bg-md-ok-container px-2.5 py-0.5 text-[11px] font-medium text-md-on-ok-container">
                      On time
                    </span>
                  ) : null}
                </div>
              </div>

              {/* Airport-Local Times */}
              <div className="mt-3.5 grid grid-cols-[1fr_auto_1fr] items-center gap-3 tabular-nums">
                <div>
                  <div className="text-xs text-md-on-surface-variant">
                    {originAirport?.city ?? leg.originIata} ({leg.originIata})
                  </div>
                  <div className="mt-0.5 text-2xl font-bold text-md-on-surface">
                    {dep.time}
                    <span className="ml-1 text-[11px] font-normal text-md-on-surface-variant">
                      {dep.tzLabel}
                    </span>
                  </div>
                  <div className="text-xs text-md-on-surface-variant">
                    {dep.date} · {leg.departureTerminal} · Gate {leg.departureGate}
                  </div>
                </div>

                <div className="flex flex-col items-center gap-0.5 text-md-on-surface-variant">
                  <span className="text-[11px] tabular-nums">
                    {formatMinutesCompact(leg.durationMinutes)}
                  </span>
                  <ArrowRight className="h-4 w-4 text-md-primary" />
                </div>

                <div className="text-right">
                  <div className="text-xs text-md-on-surface-variant">
                    {destAirport?.city ?? leg.destinationIata} ({leg.destinationIata})
                  </div>
                  <div className="mt-0.5 text-2xl font-bold text-md-on-surface">
                    {arr.time}
                    <span className="ml-1 text-[11px] font-normal text-md-on-surface-variant">
                      {arr.tzLabel}
                    </span>
                  </div>
                  <div className="text-xs text-md-on-surface-variant">
                    {arr.date} · {leg.arrivalTerminal} · Gate {leg.arrivalGate}
                  </div>
                  {showBaggageBelt && (
                    <div className="mt-1.5 flex justify-end">
                      {leg.arrivalBaggage ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-md-primary-container px-2.5 py-0.5 text-[11px] font-semibold text-md-on-primary-container tabular-nums">
                          <Luggage className="h-3 w-3 shrink-0" />
                          <span>Belt {leg.arrivalBaggage}</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-md-surface-container-highest px-2.5 py-0.5 text-[11px] font-medium text-md-on-surface-variant">
                          <Luggage className="h-3 w-3 shrink-0 opacity-75" />
                          <span>Belt TBD</span>
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Pre-Departure Inbound Aircraft Check */}
              {showInboundCheck && (
                <InboundAircraftCard
                  leg={leg}
                  status={inboundByLegId[leg.id]}
                  loading={inboundLoadingLegIds.has(leg.id)}
                  error={inboundErrorByLegId[leg.id]}
                  onCheck={onCheckInbound}
                  onSaveManualTail={onSaveManualTail}
                />
              )}

              {/* In-Flight Progress */}
              {leg.status === "in_flight" && (
                <div className="mt-3.5">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-md-surface-container-highest">
                    <div
                      className="h-full rounded-full bg-md-primary"
                      style={{ width: `${Math.round(leg.progress * 100)}%` }}
                    />
                  </div>
                  <div className="mt-1.5 flex items-center justify-between text-[11px] text-md-on-surface-variant tabular-nums">
                    <span className={leg.livePosition ? "font-medium text-md-ok" : ""}>
                      {leg.livePosition ? `${formatLiveSource(leg.livePosition.source)} · ${formatUpdatedAgo(leg.livePosition.updatedAtUtc, nowMs)}` : "Schedule estimate · no fresh GPS"}
                    </span>
                    <span>
                      {Math.round(leg.progress * 100)}% ·{" "}
                      {formatMinutesCompact(leg.durationMinutes * (1 - leg.progress))}{" "}
                      left
                    </span>
                  </div>
                </div>
              )}

              {/* 1-Tap Official Cross-Check Links */}
              {(() => {
                const checkLinks = buildOfficialCheckLinks(leg);
                if (checkLinks.length === 0) return null;
                return (
                  <div
                    className="mt-3.5 flex flex-wrap items-center gap-1.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <span className="mr-0.5 text-[11px] font-medium text-md-on-surface-variant">
                      Verify live:
                    </span>
                    {checkLinks.map((link) => (
                      <a
                        key={link.id}
                        href={link.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={link.description}
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                          link.kind === "airline"
                            ? "bg-md-primary-container/80 text-md-on-primary-container hover:brightness-110"
                            : "bg-md-surface-container-highest text-md-on-surface hover:bg-md-secondary-container hover:text-md-on-secondary-container"
                        }`}
                      >
                        <span>{link.label}</span>
                        <ExternalLink className="h-3 w-3 opacity-75" />
                      </a>
                    ))}
                  </div>
                );
              })()}

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-md-outline-variant/40 pt-2.5 text-[11px] text-md-on-surface-variant">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectLeg(leg.id);
                    toggleAircraftDetails(leg.id);
                  }}
                  className="inline-flex items-center gap-1.5 font-medium text-md-primary transition hover:underline"
                >
                  <Camera className="h-3.5 w-3.5" />
                  <span>Aircraft & photo</span>
                  {isAircraftOpen ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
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
          );
        })}
      </div>

      {/* Unified Airport Weather (includes Klaipėda / Palanga PLQ wind) */}
      <WeatherStrip weatherList={weatherList} weatherError={weatherError} />
    </div>
  );
}
