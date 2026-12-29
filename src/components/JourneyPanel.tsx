"use client";

import TransferEstimate from "./TransferEstimate";
import { useState, useEffect, useRef } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  CalendarDays,
  ChevronRight,
  Sun,
  Moon,
  Share,
  X,
  BookOpen,
  ExternalLink,
  Footprints,
  Globe,
  Link2,
  Luggage,
  MessageCircle,
  Plane,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { resolveAirport } from "@/lib/airports";
import { formatMinutesCompact } from "@/lib/connectionRisk";
import { CPH_MAP_URL, isKnownGate } from "@/lib/cphTransfer";
import {
  buildOfficialCheckLinks,
  detectJourneyDateWarning,
} from "@/lib/officialLinks";
import { trackedLegs } from "@/lib/travelRefresh";
import { getJourneyRefreshStatus } from "@/lib/refreshStatus";
import type {
  AircraftEnrichment,
  AirportWeather,
  ComputedLeg,
  ConnectionAssessment,
  CphTransferInfo,
  InboundAircraftStatus,
  Journey,
  LivePositionSource,
} from "@/lib/types";
import {
  buildWhatsAppSummaryText,
  buildWhatsAppUrl,
} from "@/lib/whatsappSummary";
import AircraftDetailsCard from "./AircraftDetailsCard";
import InboundAircraftCard from "./InboundAircraftCard";
import JourneySetupForm from "./JourneySetupForm";
import RouteMap, { Jet } from "./RouteMap";
import WeatherStrip, { WeatherIcon } from "./WeatherStrip";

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

export function formatAirportTime(
  iso: string,
  timeZone?: string,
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

function formatUpdatedAgo(
  iso: string | undefined,
  nowMs: number,
): string | null {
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
  toMinutes: number | null,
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

function TripHeader({ add, share }: { add?: () => void; share?: () => void }) {
  const [light, setLight] = useState(false);
  useEffect(() => {
    let initial = document.documentElement.classList.contains("light");
    try {
      initial = localStorage.getItem("tracker.theme") === "light";
    } catch {}
    document.documentElement.classList.toggle("light", initial);
    Promise.resolve().then(() => setLight(initial));
  }, []);
  function toggle() {
    const next = document.documentElement.classList.toggle("light");
    setLight(next);
    try {
      localStorage.setItem("tracker.theme", next ? "light" : "dark");
    } catch {}
  }
  return (
    <div className="dashboard">
      <header>
        <div className="wrap between">
          <div className="brand">
            <svg viewBox="0 0 36 36" aria-hidden="true">
              <path d="M2 16 34 3 20 34l-3-13L34 3 13 18Z" fill="var(--key)" />
              <path d="m2 22 11 2 1 10Z" fill="var(--positive)" />
            </svg>
            Flight Tracker
          </div>
          <div className="row nav">
            <button className="icon" onClick={toggle} aria-label="Switch theme">
              {light ? <Moon /> : <Sun />}
            </button>
            {add && (
              <>
                <span className="sep" />
                <button
                  className="button ghost new"
                  onClick={add}
                  aria-label="New trip"
                >
                  <Plus />
                  <span>New trip</span>
                </button>
                <button
                  className="button primary"
                  onClick={share}
                  aria-label="Share trip"
                >
                  <Share />
                  <span>
                    Share<span className="desktop"> trip</span>
                  </span>
                </button>
              </>
            )}
          </div>
        </div>
      </header>
    </div>
  );
}

function statusOf(leg: ComputedLeg) {
  if (leg.statusDetail === "gate_closed") return ["alert", "Gate closed"];
  if (leg.statusDetail === "possible_cancellation") return ["alert", "Possible cancellation"];
  const delay = leg.effectiveDelayMinutes;
  switch (leg.status) {
    case "diverted":
    case "incident":
    case "cancelled":
      return ["alert", leg.status.toUpperCase()];
    case "landed":
      return [
        "good",
        "Landed" + (leg.arrivalBaggage ? " · Belt " + leg.arrivalBaggage : ""),
      ];
    case "boarding":
      return ["", "Boarding"];
    case "in_flight":
      return delay
        ? ["warning", "In flight · +" + delay + " min"]
        : [
            "",
            "In flight · " +
              Math.ceil(leg.durationMinutes * (1 - leg.progress)) +
              " min left",
          ];
    default:
      return delay
        ? ["warning", "Delayed +" + delay + " min"]
        : leg.status === "delayed"
          ? ["warning", "Delayed"]
          : leg.dataSource && leg.dataSource !== "aerodatabox"
            ? ["good", "On time"]
            : ["", "Scheduled"];
  }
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
  const [expandedAircraftLegIds, setExpandedAircraftLegIds] = useState<
    Set<string>
  >(() => new Set());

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

  const dialog = useRef<HTMLDialogElement>(null);
  const [sheet, setSheet] = useState<
    "share" | "transfer" | "flight" | "weather" | "remove"
  >("share");
  function show(view: typeof sheet) {
    setSheet(view);
    dialog.current?.showModal();
  }
  if (!currentJourney || !legs.length)
    return (
      <>
        <TripHeader />
        <div className="welcome">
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
                  Enter the flight numbers on your ticket.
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
        </div>
      </>
    );
  const outbound = legs.find((leg) => leg.id === worstRisk?.toLegId);
  const refreshStatus = getJourneyRefreshStatus(trackedLegs(legs, nowMs), nowMs);
  const dateWarning = detectJourneyDateWarning(legs);
  const whatsappSummary = buildWhatsAppSummaryText(legs, worstRisk, { nowMs });
  const whatsappUrl = whatsappSummary
    ? buildWhatsAppUrl(whatsappSummary)
    : null;
  const lastUpdatedTitle = refreshStatus.lastUpdatedUtc
    ? `Oldest tracked flight synced at ${new Date(refreshStatus.lastUpdatedUtc).toISOString()}`
    : undefined;
  const displayTravelDate = currentJourney.travelDate ?? legs[0]?.flightDate;

  const first = legs[0],
    last = legs[legs.length - 1];
  const city = (code: string, leg: ComputedLeg) =>
    resolveAirport(code, leg)?.city || code;
  const airports = new Map(
    legs.flatMap((l) =>
      [l.originIata, l.destinationIata].map(
        (code) => [code, resolveAirport(code, l)] as const,
      ),
    ),
  );
  const connection = worstRisk;
  const cph =
    connection?.airportIata === "CPH" &&
    !connection.airportChange &&
    cphTransfer?.fromGate === connection.fromGate &&
    cphTransfer?.toGate === connection.toGate &&
    !cphTransferError
      ? cphTransfer
      : null;
  const passport = cph?.passportControl;
  const safe = connection?.riskLevel === "safe",
    tight = connection?.riskLevel === "tight";
  const disrupted =
    connection && ["cancelled", "at_risk"].includes(connection.riskLevel);
  const title =
    sheet === "share"
      ? "Share trip"
      : sheet === "transfer"
        ? "Transfer details"
        : sheet === "remove"
          ? "Remove trip?"
          : sheet === "weather"
            ? "Weather details"
            : "Flight details";
  return (
    <>
      <TripHeader
        add={() => onOpenAddModal(null)}
        share={() => show("share")}
      />
      <div className="dashboard">
        <div className="route">
          <div className="wrap">
            <div className="hero">
              <div className="date">
                <CalendarDays />
                {displayTravelDate
                  ? new Date(
                      displayTravelDate + "T12:00:00Z",
                    ).toLocaleDateString("en-GB", {
                      weekday: "short",
                      day: "numeric",
                      month: "long",
                      year: "numeric",
                      timeZone: "UTC",
                    })
                  : first.flightNumber}
              </div>
              <h1>
                {city(first.originIata, first)}{" "}
                <span>
                  <ArrowRight />
                  {city(last.destinationIata, last)}
                </span>
              </h1>
              {refreshStatus.isPast ? (
                <span className="refresh" title="Live updates ended 24 hours after arrival">
                  <CalendarDays /> Past trip
                </span>
              ) : (
                <button
                  id="btn-refresh-flights"
                  className={"refresh " + (refreshStatus.isStale ? "alert" : "")}
                  aria-label="Refresh flights"
                  title={lastUpdatedTitle}
                  disabled={isRefreshing || isOffline}
                  onClick={onRefreshJourney}
                >
                  <RefreshCw className={isRefreshing ? "animate-spin" : ""} />
                  {isRefreshing ? "Refreshing…" : refreshStatus.label}
                </button>
              )}
            </div>
            <RouteMap legs={legs} open={onOpenGlobe} />
          </div>
        </div>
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

        <div className={"wrap board" + (!connection ? " direct" : "")}>
          {connection && (
            <button
              className={
                "card transfer " + (safe ? "" : tight ? "held" : "risk")
              }
              onClick={() => show("transfer")}
            >
              <span className="inside block">
                <span className="between">
                  <strong className="heading">
                    {airports.get(connection.airportIata)?.city ||
                      connection.airportIata}{" "}
                    transfer
                  </strong>
                  <span className="pill">
                    {safe ? <CheckCircle2 /> : <CircleAlert />}
                    {safe
                      ? "On track"
                      : tight
                        ? "Tight"
                        : disrupted
                          ? "Check trip"
                          : "At risk"}
                  </span>
                </span>
                <span className="transferdata">
                  {disrupted ? (
                    <strong className="alert">{connection.headline}</strong>
                  ) : (
                    <span className="wait">
                      <b>{connection.effectiveBufferMinutes}</b>
                      <span>min</span>
                    </span>
                  )}
                  <span className="gates">
                    <span className="gate">
                      <small>Arrive</small>
                      <b>{connection.fromGate || "TBD"}</b>
                    </span>
                    <ArrowRight />
                    <span className="gate">
                      <small>Depart</small>
                      <b>{connection.toGate || "TBD"}</b>
                    </span>
                  </span>
                </span>
              </span>
              <span className="detail between">
                {connection.airportChange ? (
                  "Allow for travel to " + connection.toAirportIata
                ) : cph && cph.walkMinutes !== null ? (
                  <>
                    <span className="row">
                      <Footprints />
                      <span>
                        <b>{cph.walkMinutes} min</b> walk
                      </span>
                    </span>
                    {passport && cph.requiresPassportControl && (
                      <span className="row">
                        <BookOpen />
                        <span>
                          Passport{" "}
                          <b>
                            {passport.stale
                              ? "Cached"
                              : formatWaitRange(
                                  passport.minMinutes,
                                  passport.maxMinutes,
                                ) || "TBD"}
                          </b>
                        </span>
                      </span>
                    )}
                  </>
                ) : (
                  "Transfer details"
                )}
                <ChevronRight />
              </span>
            </button>
          )}
          <section className="card flights">
            <div className="between">
              <h2>Flights</h2>
              <small>All times local</small>
            </div>
            {legs.map((leg) => {
              const originAirport = resolveAirport(leg.originIata, leg);
              const destAirport = resolveAirport(leg.destinationIata, leg);
              const dep = formatAirportTime(
                leg.estimatedDepartureUtc,
                leg.originTimezone ?? originAirport?.timezone,
              );
              const arr = formatAirportTime(
                leg.estimatedArrivalUtc,
                leg.destinationTimezone ?? destAirport?.timezone,
              );

              const [tone, status] = statusOf(leg);
              const live = leg.status === "in_flight";
              const pct = 100 * leg.progress + "%";
              return (
                <button
                  key={leg.id}
                  className="leg"
                  onClick={() => {
                    onSelectLeg(leg.id);
                    show("flight");
                  }}
                >
                  <span className="between">
                    <span className="flightid row">
                      {leg.flightNumber}{" "}
                      <small>
                        {leg.airline === "Scandinavian Airlines"
                          ? "SAS"
                          : leg.airline.length < 14
                            ? leg.airline
                            : ""}
                      </small>
                    </span>
                    <span className="row">
                      <span className={"status " + tone}>{status}</span>
                      <ChevronRight />
                    </span>
                  </span>
                  <span className="stops">
                    <span>
                      <b className="time">{dep.time}</b>
                      <span className="city">
                        {originAirport?.city || leg.originIata}
                      </span>
                    </span>
                    <span>
                      <span className={live ? "line live" : "line"}>
                        {live && (
                          <i className="progress" style={{ width: pct }} />
                        )}
                        <span
                          style={live ? { left: pct } : undefined}
                          className="marker"
                        >
                          <Jet />
                        </span>
                        <small>
                          {formatMinutesCompact(leg.durationMinutes)}
                        </small>
                      </span>
                    </span>
                    <span>
                      <b className="time">{arr.time}</b>
                      <span className="city">
                        {destAirport?.city || leg.destinationIata}
                      </span>
                    </span>
                  </span>
                  <span className="between legsmeta">
                    <span>
                      Gate <b>{leg.departureGate}</b>
                    </span>
                    <span>
                      Gate <b>{leg.arrivalGate}</b>
                    </span>
                  </span>
                  {dep.date !== arr.date && (
                    <small>
                      {dep.date} → {arr.date}
                    </small>
                  )}
                </button>
              );
            })}
          </section>
          <section className="card weather">
            <button onClick={() => show("weather")}>
              <span className="between">
                <strong className="heading">Local time &amp; weather</strong>
                <ChevronRight />
              </span>
              {Array.from(airports).map(([code, airport]) => {
                const w = weatherList.find(
                  (item) => item.iata === code || item.icao === airport?.icao,
                );
                return (
                  <span key={code} className="wx">
                    <span>{airport?.city || code}</span>
                    <small>
                      {airport?.timezone
                        ? formatAirportTime(
                            new Date(nowMs).toISOString(),
                            airport.timezone,
                          ).time
                        : "—"}
                    </small>
                    <span className="row">
                      {w?.weatherWarning && (
                        <AlertTriangle className="warning" />
                      )}
                      {w && <WeatherIcon condition={w.condition} />}
                      {w?.tempC != null ? w.tempC + "°C" : "—"}
                    </span>
                  </span>
                );
              })}
            </button>
          </section>
        </div>
        <footer className="wrap between">
          <button className="row" onClick={onOpenGlobe}>
            <Globe />
            3D Globe
          </button>
          <small>Estimated route</small>
          <button className="row" onClick={() => show("remove")}>
            <Trash2 />
            Remove
          </button>
        </footer>
      </div>
      <div className="mx-auto max-w-3xl px-4 pb-5">
        {/* Saved Trip Switcher */}
        {journeys.length > 1 && (
          <div className="flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]">
            {[false, true].map((completed) => {
              const group = journeys.filter(
                (j) => j.legs.every((l) => l.status === "landed") === completed,
              );
              if (!group.length) return null;
              return (
                <div
                  key={String(completed)}
                  className="flex items-center gap-2"
                >
                  <span className="text-xs">
                    {completed ? "Archive" : "Trips"}
                  </span>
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
                </div>
              );
            })}
          </div>
        )}
      </div>
      <dialog
        className="trip-dialog"
        ref={dialog}
        aria-label={title}
        onClick={(e) => {
          if (e.target === e.currentTarget) dialog.current?.close();
        }}
      >
        <div>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-xl font-semibold">{title}</h2>
            <button
              className="p-2"
              aria-label="Close"
              onClick={() => dialog.current?.close()}
            >
              <X />
            </button>
          </div>
          {sheet === "remove" && (
            <>
              <p>
                {currentJourney.title} · {displayTravelDate}
              </p>
              <button
                className="mt-4 w-full rounded-xl bg-md-error-container text-md-on-error-container"
                onClick={() => {
                  dialog.current?.close();
                  onDeleteJourney(currentJourney.id);
                }}
              >
                Remove from this device
              </button>
            </>
          )}
          {sheet === "share" && (
            <>
              <p className="mb-4 whitespace-pre-line text-sm">
                {whatsappSummary}
              </p>
              <div className="flex gap-2">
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
              </div>
            </>
          )}
          {sheet === "transfer" && worstRisk && (
            <>
              <p>
                {worstRisk.airportIata} · {worstRisk.headline}
              </p>
              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-current/15 pt-3 text-xs font-medium tabular-nums">
                <span className="opacity-80">Arr gate</span>
                <span className="text-sm font-bold">
                  {worstRisk.fromGate || "TBD"}
                </span>
                <ArrowRight className="h-3.5 w-3.5 opacity-60" />
                <span className="opacity-80">Dep gate</span>
                <span className="text-sm font-bold">
                  {worstRisk.toGate || "TBD"}
                </span>
              </div>

              {!worstRisk.airportChange && worstRisk.airportIata === "CPH" && (
                <div className="mt-2.5 border-t border-current/10 pt-2.5 text-xs">
                  {!(
                    isKnownGate(worstRisk.fromGate) &&
                    isKnownGate(worstRisk.toGate)
                  ) ? (
                    <p className="text-[11px] opacity-75">
                      Walk &amp; passport wait times load once both gates are
                      known.
                    </p>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 tabular-nums">
                          <span
                            className="inline-flex items-center gap-1.5 font-medium"
                            title={
                              cphTransfer?.walkNote ??
                              "Estimated CPH pier-to-pier walk"
                            }
                          >
                            <Footprints className="h-3.5 w-3.5 shrink-0 opacity-80" />
                            {cphTransferLoading && !cphTransfer ? (
                              <span className="opacity-80">
                                Checking walk &amp; passport…
                              </span>
                            ) : cphTransfer &&
                              cphTransfer.walkMinutes !== null ? (
                              <span>
                                {cphTransfer.walkMinutes === 0
                                  ? "0 min (same gate)"
                                  : `~${cphTransfer.walkMinutes} min walk est.`}
                              </span>
                            ) : cphTransfer ? (
                              <span className="opacity-80">
                                Walk time unavailable
                              </span>
                            ) : (
                              <span className="opacity-80">
                                Walk time pending
                              </span>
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
                                    cphTransfer.passportControl.maxMinutes,
                                  ) ?? "open"}
                                  {cphTransfer.passportControl.stale
                                    ? " (cached)"
                                    : ""}
                                  {formatUpdatedAgo(
                                    cphTransfer.passportControl.updatedAtUtc,
                                    nowMs,
                                  )
                                    ? ` · ${formatUpdatedAgo(cphTransfer.passportControl.updatedAtUtc, nowMs)}`
                                    : ""}
                                </span>
                              ) : cphTransfer.passportControl.status ===
                                "estimated" ? (
                                <span>
                                  Passport est.{" "}
                                  {formatWaitRange(
                                    cphTransfer.passportControl.minMinutes,
                                    cphTransfer.passportControl.maxMinutes,
                                  ) ?? "2–8 min"}
                                </span>
                              ) : cphTransfer.passportControl.status ===
                                "unconfigured" ? (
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
                                  cphTransfer.security.maxMinutes,
                                ) ?? "open"}
                                {cphTransfer.security.stale ? " (cached)" : ""}
                                {formatUpdatedAgo(
                                  cphTransfer.security.updatedAtUtc,
                                  nowMs,
                                )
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
                                  (q.waitMinutes !== null
                                    ? `${q.waitMinutes} min`
                                    : (q.message ?? "—"));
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
                                  (q.waitMinutes !== null
                                    ? `${q.waitMinutes} min`
                                    : (q.message ?? "—"));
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
              {outbound && (
                <TransferEstimate
                  key={outbound.id}
                  connection={worstRisk}
                  outbound={outbound}
                  nowMs={nowMs}
                  cph={cphTransferError ? null : cphTransfer}
                />
              )}
            </>
          )}
          {sheet === "flight" && (
            <>
              {legs.map((leg, idx) => {
                const isActive = leg.id === activeLegId;

                if (!isActive) return null;
                const originAirport = resolveAirport(leg.originIata, leg);
                const destAirport = resolveAirport(leg.destinationIata, leg);
                const dep = formatAirportTime(
                  leg.estimatedDepartureUtc,
                  leg.originTimezone ?? originAirport?.timezone,
                );
                const arr = formatAirportTime(
                  leg.estimatedArrivalUtc,
                  leg.destinationTimezone ?? destAirport?.timezone,
                );
                const updatedAgo = formatUpdatedAgo(leg.lastUpdatedUtc, nowMs);
                const isFinalLeg = idx === legs.length - 1;
                const showBaggageBelt =
                  Boolean(leg.arrivalBaggage) ||
                  isFinalLeg ||
                  leg.status === "landed";
                const isAircraftOpen = expandedAircraftLegIds.has(leg.id);
                const enrichment = enrichmentByLegId[leg.id] ?? null;
                const enrichmentLoading = enrichmentLoadingLegId === leg.id;
                const showInboundCheck =
                  leg.status === "scheduled" ||
                  leg.status === "boarding" ||
                  leg.status === "delayed";

                return (
                  <div key={leg.id}>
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
                        {["diverted", "incident"].includes(leg.status) ||
                        (leg.status === "delayed" &&
                          !leg.effectiveDelayMinutes) ? (
                          <strong
                            role="alert"
                            className="text-md-error uppercase"
                          >
                            {leg.status}
                          </strong>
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
                          {originAirport?.city ?? leg.originIata} (
                          {leg.originIata})
                        </div>
                        <div className="mt-0.5 text-2xl font-bold text-md-on-surface">
                          {dep.time}
                          <span className="ml-1 text-[11px] font-normal text-md-on-surface-variant">
                            {dep.tzLabel}
                          </span>
                        </div>
                        <div className="text-xs text-md-on-surface-variant">
                          {dep.date} · {leg.departureTerminal} · Gate{" "}
                          {leg.departureGate}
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
                          {destAirport?.city ?? leg.destinationIata} (
                          {leg.destinationIata})
                        </div>
                        <div className="mt-0.5 text-2xl font-bold text-md-on-surface">
                          {arr.time}
                          <span className="ml-1 text-[11px] font-normal text-md-on-surface-variant">
                            {arr.tzLabel}
                          </span>
                        </div>
                        <div className="text-xs text-md-on-surface-variant">
                          {arr.date} · {leg.arrivalTerminal} · Gate{" "}
                          {leg.arrivalGate}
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
                            style={{
                              width: `${Math.round(leg.progress * 100)}%`,
                            }}
                          />
                        </div>
                        <div className="mt-1.5 flex items-center justify-between text-[11px] text-md-on-surface-variant tabular-nums">
                          <span
                            className={
                              leg.livePosition ? "font-medium text-md-ok" : ""
                            }
                          >
                            {leg.livePosition
                              ? `${formatLiveSource(leg.livePosition.source)} · ${formatUpdatedAgo(leg.livePosition.updatedAtUtc, nowMs)}`
                              : "Schedule estimate · no fresh GPS"}
                          </span>
                          <span>
                            {Math.round(leg.progress * 100)}% ·{" "}
                            {formatMinutesCompact(
                              leg.durationMinutes * (1 - leg.progress),
                            )}{" "}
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
                      <div
                        className="mt-2.5"
                        onClick={(e) => e.stopPropagation()}
                      >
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
            </>
          )}
          {sheet === "weather" && (
            <WeatherStrip
              weatherList={weatherList}
              weatherError={weatherError}
            />
          )}
        </div>
      </dialog>
    </>
  );
}
