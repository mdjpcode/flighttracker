"use client";

import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  Pencil,
  PlaneLanding,
  RefreshCw,
  WifiOff,
} from "lucide-react";
import {
  buildFlightradar24Url,
  formatRelativeAge,
  normalizeRegistration,
} from "@/lib/inboundHelpers";
import type { ComputedLeg, InboundAircraftStatus } from "@/lib/types";

interface InboundAircraftCardProps {
  leg: Pick<
    ComputedLeg,
    "id" | "flightNumber" | "originIata" | "registration" | "manualRegistration"
  >;
  status?: InboundAircraftStatus;
  loading: boolean;
  error?: string | null;
  onCheck: (legId: string) => void;
  onSaveManualTail: (legId: string, registration: string | null) => void;
}

const STATE_STYLES: Record<
  InboundAircraftStatus["state"],
  { box: string; bar: string }
> = {
  at_origin: {
    box: "bg-md-ok-container/85 text-md-on-ok-container",
    bar: "bg-md-ok",
  },
  approaching: {
    box: "bg-md-primary-container/85 text-md-on-primary-container",
    bar: "bg-md-primary",
  },
  elsewhere: {
    box: "bg-md-amber-container/85 text-md-on-amber-container",
    bar: "bg-md-amber",
  },
  unavailable: {
    box: "bg-md-surface-container-high text-md-on-surface-variant",
    bar: "bg-md-outline",
  },
};

function StateIcon({ status }: { status: InboundAircraftStatus }) {
  if (status.state === "at_origin") {
    return <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-md-ok" />;
  }
  if (status.state === "approaching") {
    return <PlaneLanding className="mt-0.5 h-5 w-5 shrink-0 text-md-primary" />;
  }
  if (status.state === "elsewhere") {
    return <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-md-amber" />;
  }
  if (status.reason === "no_signal") {
    return <WifiOff className="mt-0.5 h-5 w-5 shrink-0 opacity-75" />;
  }
  return <Clock className="mt-0.5 h-5 w-5 shrink-0 opacity-75" />;
}

function buildSubline(
  status: InboundAircraftStatus,
  originIata: string,
  effectiveReg?: string
): string | null {
  if (status.state === "at_origin") {
    const parts = [effectiveReg, "On the ground"];
    if (status.previousRoute) parts.push(`Last ${status.previousRoute}`);
    return parts.filter(Boolean).join(" · ");
  }

  if (status.state === "approaching") {
    const route = status.currentCallsign
      ? `${status.currentCallsign}${status.previousRoute ? ` (${status.previousRoute})` : ""}`
      : status.previousRoute || effectiveReg;
    const dist =
      status.distanceMiles !== undefined
        ? `${status.distanceMiles} mi away`
        : `Heading to ${originIata}`;
    return [route, dist].filter(Boolean).join(" · ");
  }

  if (status.state === "elsewhere") {
    const parts = [effectiveReg];
    if (status.distanceMiles !== undefined) {
      parts.push(`${status.distanceMiles} mi away`);
    }
    if (status.currentAirport) {
      parts.push(`Parked at ${status.currentAirport.iata}`);
    } else if (status.onGround === false) {
      parts.push(`Not heading to ${originIata} yet`);
    }
    return parts.filter(Boolean).join(" · ") || null;
  }

  if (status.reason === "unassigned") {
    return "Airlines usually assign the tail 2–12 hrs before takeoff";
  }
  if (status.reason === "no_signal") {
    return "May be parked powered off between flights";
  }
  return null;
}

function getArrivalTileValue(status: InboundAircraftStatus): string {
  if (status.state === "at_origin") return "At airport";
  if (status.state === "approaching") {
    return status.estimatedMinutesOut
      ? `~${status.estimatedMinutesOut}m est.`
      : "Inbound";
  }
  return status.onGround ? "Parked" : "Not inbound";
}

export default function InboundAircraftCard({
  leg,
  status,
  loading,
  error = null,
  onCheck,
  onSaveManualTail,
}: InboundAircraftCardProps) {
  const [isEditingTail, setIsEditingTail] = useState(false);
  const [tailDraft, setTailDraft] = useState("");
  const [tailError, setTailError] = useState<string | null>(null);

  const apiReg = normalizeRegistration(leg.registration);
  const manualReg = normalizeRegistration(leg.manualRegistration);
  const effectiveReg = manualReg ?? normalizeRegistration(status?.registration) ?? apiReg;
  const fr24Url = buildFlightradar24Url({
    registration: effectiveReg,
    flightNumber: leg.flightNumber,
  });

  function openTailEditor() {
    setTailDraft(manualReg ?? apiReg ?? "");
    setTailError(null);
    setIsEditingTail(true);
  }

  function handleSaveTail() {
    const trimmed = tailDraft.trim();
    if (!trimmed) {
      setTailError("Enter a tail number (e.g. PH-EXA) or tap Clear.");
      return;
    }
    const normalized = normalizeRegistration(trimmed);
    if (!normalized) {
      setTailError("Use 2–12 letters, numbers, or hyphens (e.g. PH-EXA).");
      return;
    }
    setTailError(null);
    setIsEditingTail(false);
    onSaveManualTail(leg.id, normalized);
  }

  function handleClearManualTail() {
    setTailDraft("");
    setTailError(null);
    setIsEditingTail(false);
    onSaveManualTail(leg.id, null);
  }

  if (loading && !status) {
    return (
      <div
        onClick={(e) => e.stopPropagation()}
        className="mt-3.5 flex items-center gap-2 rounded-2xl bg-md-surface-container-high px-3.5 py-3 text-xs text-md-on-surface-variant"
      >
        <Loader2 className="h-4 w-4 animate-spin text-md-primary" />
        <span>Checking if the plane has arrived…</span>
      </div>
    );
  }

  if (!status) {
    if (!error) return null;
    return (
      <div
        onClick={(e) => e.stopPropagation()}
        className="mt-3.5 flex items-center justify-between gap-2 rounded-2xl bg-md-surface-container-high px-3.5 py-3 text-xs text-md-on-surface-variant"
      >
        <span>{error}</span>
        <button
          type="button"
          onClick={() => onCheck(leg.id)}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-xs font-medium text-md-on-surface transition hover:bg-white/15"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Check</span>
        </button>
      </div>
    );
  }

  const style = STATE_STYLES[status.state];
  const subline = buildSubline(status, leg.originIata, effectiveReg);
  const showMetrics =
    status.state !== "unavailable" &&
    (status.onGround !== undefined ||
      status.altitudeFt !== undefined ||
      status.groundSpeedKts !== undefined);
  const showProgress =
    status.state !== "unavailable" && typeof status.routeProgressPct === "number";
  const showInlineTailInput =
    isEditingTail || (status.reason === "unassigned" && !effectiveReg);

  const updatedAge =
    formatRelativeAge(status.positionUpdatedAtUtc ?? status.checkedAtUtc) ?? "just now";
  const sourceLabel =
    status.source === "adsb.lol"
      ? "ADSB.lol"
      : status.source === "airlabs"
        ? "AirLabs"
        : null;

  const progressLeft =
    status.routeOriginIata ?? (status.state === "at_origin" ? "Arrived" : "En route");
  const progressRight =
    status.state === "approaching" || status.state === "at_origin"
      ? leg.originIata
      : (status.routeDestIata ?? leg.originIata);
  const progressMid =
    status.distanceMiles !== undefined
      ? `${status.distanceMiles} mi ${status.state === "approaching" ? "to" : "from"} ${leg.originIata}`
      : "";

  return (
    <section
      aria-label={`Aircraft location for ${leg.flightNumber}`}
      onClick={(e) => e.stopPropagation()}
      className={`mt-3.5 space-y-3 rounded-2xl p-3.5 ${style.box}`}
    >
      {/* Verdict header + standalone Check button */}
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex min-w-0 items-start gap-2.5">
          <StateIcon status={status} />
          <div className="min-w-0">
            <p className="text-sm font-bold leading-snug">{status.headline}</p>
            {subline && (
              <p className="mt-0.5 text-xs leading-snug opacity-90">{subline}</p>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => onCheck(leg.id)}
          disabled={loading}
          aria-label={`Check aircraft location for ${leg.flightNumber}`}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-xs font-medium transition hover:bg-white/15 disabled:opacity-60"
        >
          {loading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" />
          )}
          <span>Check</span>
        </button>
      </div>

      {/* Quick telemetry tiles */}
      {showMetrics && (
        <div className="grid grid-cols-3 gap-2 text-xs tabular-nums">
          <div className="rounded-xl bg-black/20 px-2.5 py-2">
            <div className="opacity-70">Altitude</div>
            <div className="mt-0.5 font-semibold">
              {status.onGround
                ? "Ground"
                : status.altitudeFt !== undefined
                  ? `${status.altitudeFt.toLocaleString("en-GB")} ft`
                  : "—"}
            </div>
          </div>
          <div className="rounded-xl bg-black/20 px-2.5 py-2">
            <div className="opacity-70">Speed</div>
            <div className="mt-0.5 font-semibold">
              {status.groundSpeedKts !== undefined ? `${status.groundSpeedKts} kt` : "—"}
            </div>
          </div>
          <div className="rounded-xl bg-black/20 px-2.5 py-2">
            <div className="opacity-70">Arrival</div>
            <div className="mt-0.5 font-semibold">{getArrivalTileValue(status)}</div>
          </div>
        </div>
      )}

      {/* Route progress bar (shown only when backed by real airport coordinates) */}
      {showProgress && (
        <div>
          <div className="mb-1 flex items-center justify-between gap-2 text-xs opacity-85 tabular-nums">
            <span>{progressLeft}</span>
            <span className="truncate">{progressMid}</span>
            <span>{progressRight}</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-black/30">
            <div
              className={`h-full rounded-full transition-all duration-300 ${style.bar}`}
              style={{ width: `${status.routeProgressPct}%` }}
            />
          </div>
        </div>
      )}

      <p className="text-xs leading-snug opacity-90">{status.detail}</p>

      {error && (
        <p role="alert" className="text-xs font-medium text-md-error">
          {error}
        </p>
      )}

      {/* Simple inline manual tail entry */}
      {showInlineTailInput && (
        <div className="space-y-1.5 pt-0.5">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <input
              type="text"
              maxLength={12}
              value={tailDraft}
              onChange={(e) => {
                setTailDraft(e.target.value.toUpperCase());
                if (tailError) setTailError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleSaveTail();
                }
              }}
              placeholder="Optional tail no. (e.g. PH-EXA)"
              aria-label={`Optional tail number for ${leg.flightNumber}`}
              autoComplete="off"
              autoCapitalize="characters"
              className="min-w-0 flex-1 rounded-xl border border-md-outline bg-md-surface px-3 py-2 text-xs uppercase text-md-on-surface placeholder:normal-case placeholder:text-md-on-surface-variant/65 focus:border-md-primary focus:ring-1 focus:ring-md-primary focus:outline-none"
            />
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={handleSaveTail}
                className="rounded-full bg-md-primary px-3.5 py-2 text-xs font-semibold text-md-on-primary transition hover:brightness-105"
              >
                {effectiveReg ? "Save" : "Track"}
              </button>
              {manualReg && (
                <button
                  type="button"
                  onClick={handleClearManualTail}
                  className="rounded-full bg-white/10 px-3 py-2 text-xs font-medium transition hover:bg-white/15"
                >
                  Clear
                </button>
              )}
              {isEditingTail && (
                <button
                  type="button"
                  onClick={() => {
                    setIsEditingTail(false);
                    setTailError(null);
                  }}
                  className="rounded-full bg-white/10 px-3 py-2 text-xs font-medium transition hover:bg-white/15"
                >
                  Cancel
                </button>
              )}
            </div>
          </div>
          {tailError && <p className="text-xs font-medium text-md-error">{tailError}</p>}
        </div>
      )}

      {/* Footer: timestamp/source + Edit tail + Flightradar24 external link */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-white/10 pt-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 opacity-85">
          <span>
            {updatedAge}
            {sourceLabel ? ` · ${sourceLabel}` : ""}
          </span>
          {!showInlineTailInput && effectiveReg && (
            <button
              type="button"
              onClick={openTailEditor}
              className="inline-flex items-center gap-1 underline-offset-2 hover:underline"
            >
              <Pencil className="h-3 w-3" />
              <span>{manualReg ? "Manual tail" : "Edit tail"}</span>
            </button>
          )}
        </div>

        {fr24Url && (
          <a
            href={fr24Url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-xs font-medium transition hover:bg-white/15"
          >
            <span>Flightradar24</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
      </div>
    </section>
  );
}
