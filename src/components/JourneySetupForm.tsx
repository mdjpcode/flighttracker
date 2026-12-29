"use client";

import { useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  ChevronDown,
  ChevronUp,
  Loader2,
  Plus,
  Trash2,
} from "lucide-react";
import { getAirport } from "@/lib/airports";
import {
  addDaysToIsoDate,
  buildManualFlightLeg,
  createEmptyLegDraft,
  getLocalDateString,
  getShortTzName,
  type ManualLegDraft,
} from "@/lib/journeySetup";
import { ROUTE_PRESETS } from "@/lib/transferGuides";
import type { FlightLeg, Journey } from "@/lib/types";

interface JourneySetupFormProps {
  onCreate: (journey: Journey) => void;
  onCancel?: () => void;
  flightsConfigured?: boolean;
  initialFlights?: [string, string];
  initialTravelDate?: string;
  initialPresetId?: string | null;
}

export default function JourneySetupForm({
  onCreate,
  onCancel,
  flightsConfigured = true,
  initialFlights = ["", ""],
  initialTravelDate,
  initialPresetId = "man-ams-plq",
}: JourneySetupFormProps) {
  const todayDate = getLocalDateString();
  const tomorrowDate = addDaysToIsoDate(todayDate, 1);

  const [flight1, setFlight1] = useState(initialFlights[0]);
  const [flight2, setFlight2] = useState(initialFlights[1]);
  const [travelDate, setTravelDate] = useState(initialTravelDate || todayDate);
  const [flight2NextDay, setFlight2NextDay] = useState(false);
  const [retryLive, setRetryLive] = useState(false);
  const [showManual, setShowManual] = useState(false);

  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(
    initialPresetId
  );
  const [drafts, setDrafts] = useState<ManualLegDraft[]>(() => {
    const preset = ROUTE_PRESETS.find((p) => p.id === initialPresetId);
    if (preset) {
      return [
        createEmptyLegDraft(preset.routeCodes[0], preset.routeCodes[1], "1"),
        createEmptyLegDraft(preset.routeCodes[1], preset.routeCodes[2], "2"),
      ];
    }
    return [createEmptyLegDraft("MAN", "AMS", "1"), createEmptyLegDraft("AMS", "PLQ", "2")];
  });
  const [expandedTerminals, setExpandedTerminals] = useState<Set<string>>(
    () => new Set()
  );

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function openManualMode() {
    const secondLegDate =
      travelDate && flight2NextDay ? addDaysToIsoDate(travelDate, 1) : travelDate;
    setDrafts((prev) => {
      const preset = ROUTE_PRESETS.find((p) => p.id === selectedPresetId);
      const entries = [
        { code: flight1.trim().toUpperCase(), date: travelDate },
        { code: flight2.trim().toUpperCase(), date: secondLegDate },
      ].filter((entry) => entry.code);
      const next = [...prev];
      if (entries.length === 1 && next.length === 2 && !next[1].departureTime && !next[1].arrivalTime) {
        next.pop();
      }
      if (entries.length === 2 && next.length === 1) {
        next.push(createEmptyLegDraft(next[0].destinationIata, preset?.routeCodes[2] ?? "", "2"));
      }
      return next.map((draft, idx) => {
        const entry = entries[idx];
        const date = entry?.date || travelDate;
        return {
          ...draft,
          flightNumber: entry?.code || draft.flightNumber,
          departureDate: draft.departureTime ? draft.departureDate : date || draft.departureDate,
          arrivalDate: draft.arrivalTime ? draft.arrivalDate : date || draft.arrivalDate,
        };
      });
    });
    setError(null);
    setShowManual(true);
  }

  function applyPreset(presetId: string | null) {
    setSelectedPresetId(presetId);
    setError(null);
    const preset = ROUTE_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setDrafts((prev) => [
      {
        ...(prev[0] ?? createEmptyLegDraft(preset.routeCodes[0], preset.routeCodes[1], "1")),
        originIata: preset.routeCodes[0],
        destinationIata: preset.routeCodes[1],
      },
      {
        ...(prev[1] ?? createEmptyLegDraft(preset.routeCodes[1], preset.routeCodes[2], "2")),
        originIata: preset.routeCodes[1],
        destinationIata: preset.routeCodes[2],
      },
    ]);
  }

  function updateDraft(index: number, patch: Partial<ManualLegDraft>) {
    setDrafts((prev) =>
      prev.map((item, idx) => {
        if (idx !== index) return item;
        const next = { ...item, ...patch };
        if (patch.departureDate && !item.arrivalDate) {
          next.arrivalDate = patch.departureDate;
        }
        return next;
      })
    );
    if (index === 0 && patch.departureDate) {
      setDrafts((prev) =>
        prev.map((item, idx) => {
          if (idx !== 1 || item.departureDate) return item;
          return {
            ...item,
            departureDate: patch.departureDate!,
            arrivalDate: item.arrivalDate || patch.departureDate!,
          };
        })
      );
    }
  }

  function finalizeJourney(legs: FlightLeg[], chosenTravelDate?: string) {
    const routeCodes = [legs[0].originIata, ...legs.map((l) => l.destinationIata)];
    const effectiveDate = chosenTravelDate || legs[0]?.flightDate;
    onCreate({
      id: `journey-${Date.now()}`,
      travelerName: routeCodes.join(" → "),
      title: routeCodes.join(" → "),
      subtitle: legs.map((l) => l.flightNumber).join(" · "),
      ...(effectiveDate ? { travelDate: effectiveDate } : {}),
      legs,
    });
  }

  async function handleLookupSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const entries: Array<{ code: string; date?: string }> = [];
    if (flight1.trim()) {
      entries.push({ code: flight1.trim(), date: travelDate || undefined });
    }
    if (flight2.trim()) {
      const f2Date =
        travelDate && flight2NextDay ? addDaysToIsoDate(travelDate, 1) : travelDate || undefined;
      entries.push({ code: flight2.trim(), date: f2Date });
    }

    if (entries.length === 0) {
      setError("Enter at least Flight 1 (for example KL1072 or SK540).");
      return;
    }

    setIsSubmitting(true);
    try {
      const lookups = await Promise.all(
        entries.map(async (entry, idx) => {
          try {
            const params = new URLSearchParams({ flight: entry.code });
            if (entry.date) params.set("date", entry.date);
            const res = await fetch(`/api/flights?${params.toString()}`);
            const data = (await res.json().catch(() => ({}))) as {
              leg?: FlightLeg;
              error?: string;
            };
            if (!res.ok || !data.leg) {
              return {
                ok: false as const,
                status: res.status,
                error: `Flight ${idx + 1} (${entry.code.toUpperCase()}): ${data.error ?? `HTTP ${res.status}`}`,
              };
            }
            return {
              ok: true as const,
              leg: {
                ...data.leg,
                id: `${data.leg.flightNumber}-${Date.now()}-${idx}`,
                flightDate: data.leg.flightDate ?? entry.date,
              },
            };
          } catch {
            return {
              ok: false as const,
              error: `Flight ${idx + 1} (${entry.code.toUpperCase()}): network error.`,
            };
          }
        })
      );

      const failures = lookups.filter((r) => !r.ok);
      if (failures.length > 0) {
        const messages = failures.map((failure) => {
          if (failure.status === 429) {
            return "Live flight lookup has reached a request limit. Enter your ticket times below and choose whether to retry near departure.";
          }
          if (failure.status === 404) {
            return "No live match for the selected date. Check the flight number and date or enter your ticket times.";
          }
          return failure.error;
        });
        setError([...new Set(messages)].join(" "));
        return;
      }

      const legs = lookups
        .filter((r): r is Extract<typeof r, { ok: true }> => r.ok)
        .map((r) => r.leg)
        .sort(
          (a, b) =>
            new Date(a.scheduledDepartureUtc).getTime() -
            new Date(b.scheduledDepartureUtc).getTime()
        );

      finalizeJourney(legs, travelDate || undefined);
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleManualSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (drafts.length === 0) {
      setError("Add at least one flight.");
      return;
    }

    const missing = [...new Set(drafts.flatMap(d => [d.originIata, d.destinationIata])
      .map(code => code.trim().toUpperCase()).filter(code => !getAirport(code)))];
    let airports = {};
    if (missing.length) {
      setIsSubmitting(true);
      try {
        const res = await fetch("/api/airports?codes=" + encodeURIComponent(missing.join(",")));
        if (!res.ok) throw new Error();
        airports = (await res.json()).airports ?? {};
      } catch {
        setError("Could not resolve airport time zones. Check the codes and your connection.");
        return;
      } finally {
        setIsSubmitting(false);
      }
    }
    const legs: FlightLeg[] = [];
    for (let i = 0; i < drafts.length; i++) {
      const result = buildManualFlightLeg(drafts[i], `Flight ${i + 1}`, airports);
      if (!result.leg) {
        setError(result.error ?? `Flight ${i + 1} details are incomplete.`);
        return;
      }
      legs.push(retryLive ? { ...result.leg, pendingLiveLookup: true } : result.leg);
    }

    legs.sort(
      (a, b) =>
        new Date(a.scheduledDepartureUtc).getTime() -
        new Date(b.scheduledDepartureUtc).getTime()
    );
    finalizeJourney(legs, legs[0]?.flightDate);
  }

  if (!showManual) {
    return (
      <form onSubmit={handleLookupSubmit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-3.5">
          <div>
            <label
              htmlFor="flight-1-input"
              className="text-xs font-medium tracking-wide text-md-on-surface-variant"
            >
              Flight 1
            </label>
            <input
              id="flight-1-input"
              type="text"
              value={flight1}
              onChange={(e) => setFlight1(e.target.value.toUpperCase())}
              placeholder="e.g. KL1072 or SK540"
              autoComplete="off"
              autoCapitalize="characters"
              className="mt-1.5 min-h-14 w-full rounded-2xl border border-md-outline bg-md-surface px-4 text-base font-medium tracking-wide text-md-on-surface uppercase placeholder:font-normal placeholder:tracking-normal placeholder:normal-case placeholder:text-md-on-surface-variant/60 focus:border-md-primary focus:ring-1 focus:ring-md-primary focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="flight-2-input"
              className="text-xs font-medium tracking-wide text-md-on-surface-variant"
            >
              Flight 2 (optional)
            </label>
            <input
              id="flight-2-input"
              type="text"
              value={flight2}
              onChange={(e) => setFlight2(e.target.value.toUpperCase())}
              placeholder="e.g. BT342 or SK1734"
              autoComplete="off"
              autoCapitalize="characters"
              className="mt-1.5 min-h-14 w-full rounded-2xl border border-md-outline bg-md-surface px-4 text-base font-medium tracking-wide text-md-on-surface uppercase placeholder:font-normal placeholder:tracking-normal placeholder:normal-case placeholder:text-md-on-surface-variant/60 focus:border-md-primary focus:ring-1 focus:ring-md-primary focus:outline-none"
            />
          </div>

          <div>
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="travel-date-input"
                className="inline-flex items-center gap-1.5 text-xs font-medium tracking-wide text-md-on-surface-variant"
              >
                <Calendar className="h-3.5 w-3.5 opacity-80" />
                <span>Travel date</span>
              </label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setTravelDate(todayDate)}
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition ${
                    travelDate === todayDate
                      ? "bg-md-primary-container text-md-on-primary-container"
                      : "bg-md-surface-container-high text-md-on-surface-variant hover:text-md-on-surface"
                  }`}
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={() => setTravelDate(tomorrowDate)}
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition ${
                    travelDate === tomorrowDate
                      ? "bg-md-primary-container text-md-on-primary-container"
                      : "bg-md-surface-container-high text-md-on-surface-variant hover:text-md-on-surface"
                  }`}
                >
                  Tomorrow
                </button>
              </div>
            </div>
            <input
              id="travel-date-input"
              type="date"
              value={travelDate}
              onChange={(e) => setTravelDate(e.target.value)}
              className="mt-1.5 min-h-12 w-full rounded-2xl border border-md-outline bg-md-surface px-4 text-sm font-medium text-md-on-surface focus:border-md-primary focus:ring-1 focus:ring-md-primary focus:outline-none [color-scheme:dark]"
            />
            {flight2.trim().length > 0 && (
              <label className="mt-2 inline-flex cursor-pointer items-center gap-2 text-xs text-md-on-surface-variant select-none">
                <input
                  type="checkbox"
                  checked={flight2NextDay}
                  onChange={(e) => setFlight2NextDay(e.target.checked)}
                  className="h-4 w-4 rounded border-md-outline accent-md-primary"
                />
                <span>
                  Flight 2 departs next day
                  {travelDate ? ` (${addDaysToIsoDate(travelDate, 1)})` : ""}
                </span>
              </label>
            )}
          </div>
        </div>

        {!flightsConfigured && (
          <div className="flex items-start gap-2.5 rounded-2xl bg-md-amber-container px-3.5 py-2.5 text-xs text-md-on-amber-container">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              Live lookup needs <span className="font-mono font-medium">AERODATABOX_API_KEY</span>, <span className="font-mono font-medium">AVIATIONSTACK_API_KEY</span>{" "}
              or <span className="font-mono font-medium">AIRLABS_API_KEY</span>. You can enter
              times manually below.
            </span>
          </div>
        )}

        {error && (
          <div className="flex flex-col gap-2 rounded-2xl bg-md-error-container px-4 py-3 text-xs text-md-on-error-container">
            <p>{error}</p>
            <button
              type="button"
              onClick={openManualMode}
              className="w-fit rounded-full bg-md-surface px-3 py-1.5 text-xs font-medium text-md-primary transition hover:bg-md-surface-container-high"
            >
              Enter times manually instead
            </button>
          </div>
        )}

        <div className="flex items-center gap-2 pt-1">
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="min-h-12 rounded-full border border-md-outline-variant px-5 text-sm font-medium text-md-on-surface transition hover:bg-md-surface-container-highest"
            >
              Cancel
            </button>
          )}
          <button
            type="submit"
            disabled={isSubmitting}
            className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-full bg-md-primary px-6 text-sm font-medium text-md-on-primary transition hover:brightness-105 disabled:opacity-50"
          >
            {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
            Track Journey
          </button>
        </div>

        <button
          type="button"
          onClick={openManualMode}
          className="mx-auto py-1 text-xs font-medium text-md-primary transition hover:underline"
        >
          Enter flight times manually instead
        </button>
      </form>
    );
  }

  const isCustomRoute = selectedPresetId === null;

  return (
    <form onSubmit={handleManualSubmit} className="flex flex-col gap-3.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-md-on-surface">
          Enter flight times
        </span>
        <button
          type="button"
          onClick={() => {
            setShowManual(false);
            setError(null);
          }}
          className="text-xs font-medium text-md-primary hover:underline"
        >
          ← Flight numbers
        </button>
      </div>

      {/* M3 Filter Chips for Route */}
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
        {ROUTE_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            onClick={() => applyPreset(preset.id)}
            className={`rounded-xl px-2.5 py-2 text-left transition ${
              preset.id === selectedPresetId
                ? "bg-md-primary-container text-md-on-primary-container"
                : "border border-md-outline-variant bg-md-surface text-md-on-surface-variant hover:bg-md-surface-container-high"
            }`}
          >
            <span className="block text-[10px] font-medium uppercase opacity-80">
              {preset.direction}
            </span>
            <span className="block text-[11px] font-medium whitespace-nowrap">
              {preset.label}
            </span>
          </button>
        ))}
      </div>

      <button
        type="button"
        onClick={() => applyPreset(isCustomRoute ? "man-ams-plq" : null)}
        className="w-fit text-xs font-medium text-md-on-surface-variant underline decoration-md-outline-variant underline-offset-2 hover:text-md-primary"
      >
        {isCustomRoute ? "Use MAN ↔ PLQ route" : "Different airports?"}
      </button>

      {drafts.map((draft, idx) => {
        const originTz = getShortTzName(
          getAirport(draft.originIata)?.timezone,
          draft.departureDate ? `${draft.departureDate}T12:00:00Z` : undefined
        );
        const destTz = getShortTzName(
          getAirport(draft.destinationIata)?.timezone,
          draft.arrivalDate || draft.departureDate
            ? `${draft.arrivalDate || draft.departureDate}T12:00:00Z`
            : undefined
        );
        const termOpen = expandedTerminals.has(draft.id);

        return (
          <div
            key={draft.id}
            className="rounded-[20px] bg-md-surface-container-high p-3.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-medium text-md-on-surface">
                <span className="rounded-full bg-md-secondary-container px-2.5 py-0.5 text-[10px] font-medium text-md-on-secondary-container">
                  Flight {idx + 1}
                </span>
                {!isCustomRoute && (
                  <span className="inline-flex items-center gap-1 text-md-on-surface-variant">
                    {draft.originIata} <ArrowRight className="h-3 w-3" />{" "}
                    {draft.destinationIata}
                  </span>
                )}
              </div>
              {drafts.length > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    setDrafts((prev) => prev.filter((_, i) => i !== idx))
                  }
                  aria-label={`Remove flight ${idx + 1}`}
                  className="rounded-full p-1.5 text-md-on-surface-variant hover:bg-md-surface-container-highest hover:text-md-error"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>

            <div className="mt-2.5 flex flex-col gap-2.5">
              {isCustomRoute && (
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    maxLength={3}
                    value={draft.originIata}
                    onChange={(e) =>
                      updateDraft(idx, { originIata: e.target.value.toUpperCase() })
                    }
                    placeholder="From (e.g. MAN)"
                    className="rounded-xl border border-md-outline bg-md-surface px-3 py-2 text-xs uppercase text-md-on-surface placeholder:normal-case placeholder:text-md-on-surface-variant/60 focus:border-md-primary focus:outline-none"
                  />
                  <input
                    type="text"
                    maxLength={3}
                    value={draft.destinationIata}
                    onChange={(e) =>
                      updateDraft(idx, { destinationIata: e.target.value.toUpperCase() })
                    }
                    placeholder="To (e.g. AMS)"
                    className="rounded-xl border border-md-outline bg-md-surface px-3 py-2 text-xs uppercase text-md-on-surface placeholder:normal-case placeholder:text-md-on-surface-variant/60 focus:border-md-primary focus:outline-none"
                  />
                </div>
              )}

              <input
                type="text"
                value={draft.flightNumber}
                onChange={(e) =>
                  updateDraft(idx, { flightNumber: e.target.value.toUpperCase() })
                }
                placeholder={
                  idx === 0 ? "Flight number (e.g. KL1072)" : "Flight number (e.g. BT342)"
                }
                className="w-full rounded-xl border border-md-outline bg-md-surface px-3 py-2 text-sm uppercase text-md-on-surface placeholder:normal-case placeholder:text-md-on-surface-variant/60 focus:border-md-primary focus:outline-none"
              />

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div>
                  <label className="text-[11px] text-md-on-surface-variant">
                    Departs {draft.originIata || "origin"} ({getAirport(draft.originIata) ? originTz : "local"})
                  </label>
                  <div className="mt-1 grid grid-cols-[1.2fr_1fr] gap-1.5">
                    <input
                      type="date"
                      value={draft.departureDate}
                      onChange={(e) =>
                        updateDraft(idx, { departureDate: e.target.value })
                      }
                      className="min-w-0 rounded-xl border border-md-outline bg-md-surface px-2.5 py-2 text-xs text-md-on-surface focus:border-md-primary focus:outline-none [color-scheme:dark]"
                    />
                    <input
                      type="time"
                      value={draft.departureTime}
                      onChange={(e) =>
                        updateDraft(idx, { departureTime: e.target.value })
                      }
                      className="min-w-0 rounded-xl border border-md-outline bg-md-surface px-2.5 py-2 text-xs text-md-on-surface focus:border-md-primary focus:outline-none [color-scheme:dark]"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-[11px] text-md-on-surface-variant">
                    Arrives {draft.destinationIata || "dest"} ({getAirport(draft.destinationIata) ? destTz : "local"})
                  </label>
                  <div className="mt-1 grid grid-cols-[1.2fr_1fr] gap-1.5">
                    <input
                      type="date"
                      value={draft.arrivalDate}
                      onChange={(e) =>
                        updateDraft(idx, { arrivalDate: e.target.value })
                      }
                      className="min-w-0 rounded-xl border border-md-outline bg-md-surface px-2.5 py-2 text-xs text-md-on-surface focus:border-md-primary focus:outline-none [color-scheme:dark]"
                    />
                    <input
                      type="time"
                      value={draft.arrivalTime}
                      onChange={(e) =>
                        updateDraft(idx, { arrivalTime: e.target.value })
                      }
                      className="min-w-0 rounded-xl border border-md-outline bg-md-surface px-2.5 py-2 text-xs text-md-on-surface focus:border-md-primary focus:outline-none [color-scheme:dark]"
                    />
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() =>
                  setExpandedTerminals((prev) => {
                    const next = new Set(prev);
                    if (next.has(draft.id)) next.delete(draft.id);
                    else next.add(draft.id);
                    return next;
                  })
                }
                className="inline-flex w-fit items-center gap-1 text-[11px] font-medium text-md-on-surface-variant hover:text-md-primary"
              >
                {termOpen ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
                Terminal & gate (optional)
              </button>

              {termOpen && (
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  <input
                    type="text"
                    value={draft.departureTerminal ?? ""}
                    onChange={(e) =>
                      updateDraft(idx, { departureTerminal: e.target.value })
                    }
                    placeholder="Dep terminal"
                    className="rounded-xl border border-md-outline bg-md-surface px-2.5 py-1.5 text-xs text-md-on-surface placeholder:text-md-on-surface-variant/60"
                  />
                  <input
                    type="text"
                    value={draft.departureGate ?? ""}
                    onChange={(e) =>
                      updateDraft(idx, { departureGate: e.target.value })
                    }
                    placeholder="Dep gate"
                    className="rounded-xl border border-md-outline bg-md-surface px-2.5 py-1.5 text-xs text-md-on-surface placeholder:text-md-on-surface-variant/60"
                  />
                  <input
                    type="text"
                    value={draft.arrivalTerminal ?? ""}
                    onChange={(e) =>
                      updateDraft(idx, { arrivalTerminal: e.target.value })
                    }
                    placeholder="Arr terminal"
                    className="rounded-xl border border-md-outline bg-md-surface px-2.5 py-1.5 text-xs text-md-on-surface placeholder:text-md-on-surface-variant/60"
                  />
                  <input
                    type="text"
                    value={draft.arrivalGate ?? ""}
                    onChange={(e) =>
                      updateDraft(idx, { arrivalGate: e.target.value })
                    }
                    placeholder="Arr gate"
                    className="rounded-xl border border-md-outline bg-md-surface px-2.5 py-1.5 text-xs text-md-on-surface placeholder:text-md-on-surface-variant/60"
                  />
                </div>
              )}
            </div>
          </div>
        );
      })}

      <button
        type="button"
        onClick={() =>
          setDrafts((prev) => [
            ...prev,
            createEmptyLegDraft(
              prev[prev.length - 1]?.destinationIata ?? "",
              "",
              String(Date.now())
            ),
          ])
        }
        className="inline-flex w-fit items-center gap-1.5 rounded-full border border-md-outline-variant px-3.5 py-1.5 text-xs font-medium text-md-on-surface transition hover:bg-md-surface-container-highest"
      >
        <Plus className="h-3.5 w-3.5 text-md-primary" />
        Add another flight
      </button>

      {error && (
        <p className="rounded-2xl bg-md-error-container px-4 py-2.5 text-xs text-md-on-error-container">
          {error}
        </p>
      )}

      {flightsConfigured && (
        <label className="flex items-start gap-3 rounded-xl bg-md-surface-container-high p-3 text-sm text-md-on-surface">
          <input
            type="checkbox"
            className="mt-1 size-4 shrink-0"
            checked={retryLive}
            onChange={(e) => setRetryLive(e.target.checked)}
          />
          <span>
            Try live tracking near departure
            <span className="mt-1 block text-xs text-md-on-surface-variant">
              Starting two hours before departure, check while this trip is open and online.
              Keep ticket times until a matching flight is found.
            </span>
          </span>
        </label>
      )}

      <button
        type="submit"
        disabled={isSubmitting}
        className="min-h-12 w-full rounded-full bg-md-primary px-6 text-sm font-medium text-md-on-primary transition hover:brightness-105"
      >
        Start Tracking
      </button>
    </form>
  );
}
