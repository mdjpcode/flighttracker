"use client";

import { useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Loader2,
  Plus,
  Trash2,
} from "lucide-react";
import { getAirport } from "@/lib/airports";
import {
  buildManualFlightLeg,
  createEmptyLegDraft,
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
  initialPresetId?: string | null;
}

export default function JourneySetupForm({
  onCreate,
  onCancel,
  flightsConfigured = true,
  initialFlights = ["", ""],
  initialPresetId = "man-ams-plq",
}: JourneySetupFormProps) {
  const [flight1, setFlight1] = useState(initialFlights[0]);
  const [flight2, setFlight2] = useState(initialFlights[1]);
  const [showManual, setShowManual] = useState(false);

  // Manual entry state (hidden by default so the landing view stays just two boxes)
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(
    initialPresetId
  );
  const [separateTickets, setSeparateTickets] = useState(false);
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
    setDrafts((prev) =>
      prev.map((d, idx) => ({
        ...d,
        flightNumber:
          idx === 0 ? flight1.trim().toUpperCase() || d.flightNumber : flight2.trim().toUpperCase() || d.flightNumber,
      }))
    );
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

  function finalizeJourney(legs: FlightLeg[]) {
    const routeCodes = [legs[0].originIata, ...legs.map((l) => l.destinationIata)];
    onCreate({
      id: `journey-${Date.now()}`,
      travelerName: routeCodes.join(" → "),
      title: routeCodes.join(" → "),
      subtitle: legs.map((l) => l.flightNumber).join(" · "),
      separateTickets,
      legs,
    });
  }

  async function handleLookupSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const codes = [flight1.trim(), flight2.trim()].filter(Boolean);
    if (codes.length === 0) {
      setError("Enter at least Flight 1 (for example KL1072 or SK540).");
      return;
    }

    setIsSubmitting(true);
    try {
      const lookups = await Promise.all(
        codes.map(async (code, idx) => {
          try {
            const res = await fetch(`/api/flights?flight=${encodeURIComponent(code)}`);
            const data = (await res.json().catch(() => ({}))) as {
              leg?: FlightLeg;
              error?: string;
            };
            if (!res.ok || !data.leg) {
              return {
                ok: false as const,
                error: `Flight ${idx + 1} (${code.toUpperCase()}): ${data.error ?? `HTTP ${res.status}`}`,
              };
            }
            return {
              ok: true as const,
              leg: { ...data.leg, id: `${data.leg.flightNumber}-${Date.now()}-${idx}` },
            };
          } catch {
            return {
              ok: false as const,
              error: `Flight ${idx + 1} (${code.toUpperCase()}): network error.`,
            };
          }
        })
      );

      const failures = lookups.filter((r) => !r.ok);
      if (failures.length > 0) {
        setError(failures.map((f) => f.error).join(" "));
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

      finalizeJourney(legs);
    } finally {
      setIsSubmitting(false);
    }
  }

  function handleManualSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (drafts.length === 0) {
      setError("Add at least one flight.");
      return;
    }

    const legs: FlightLeg[] = [];
    for (let i = 0; i < drafts.length; i++) {
      const result = buildManualFlightLeg(drafts[i], `Flight ${i + 1}`);
      if (!result.leg) {
        setError(result.error ?? `Flight ${i + 1} details are incomplete.`);
        return;
      }
      legs.push(result.leg);
    }

    legs.sort(
      (a, b) =>
        new Date(a.scheduledDepartureUtc).getTime() -
        new Date(b.scheduledDepartureUtc).getTime()
    );
    finalizeJourney(legs);
  }

  if (!showManual) {
    return (
      <form onSubmit={handleLookupSubmit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-3">
          <div>
            <label
              htmlFor="flight-1-input"
              className="text-xs font-semibold tracking-wide text-slate-300 uppercase"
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
              className="mt-1.5 w-full rounded-2xl border border-slate-700 bg-slate-950 px-4 py-3.5 text-base font-semibold tracking-wide text-white uppercase placeholder:font-normal placeholder:tracking-normal placeholder:normal-case placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="flight-2-input"
              className="text-xs font-semibold tracking-wide text-slate-300 uppercase"
            >
              Flight 2 <span className="font-normal text-slate-500 normal-case">(optional)</span>
            </label>
            <input
              id="flight-2-input"
              type="text"
              value={flight2}
              onChange={(e) => setFlight2(e.target.value.toUpperCase())}
              placeholder="e.g. BT342 or SK1734"
              autoComplete="off"
              autoCapitalize="characters"
              className="mt-1.5 w-full rounded-2xl border border-slate-700 bg-slate-950 px-4 py-3.5 text-base font-semibold tracking-wide text-white uppercase placeholder:font-normal placeholder:tracking-normal placeholder:normal-case placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
            />
          </div>
        </div>

        {!flightsConfigured && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-950/40 px-3 py-2 text-xs text-amber-200">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span>
              Live lookup needs <span className="font-mono font-semibold">AVIATIONSTACK_API_KEY</span>{" "}
              or <span className="font-mono font-semibold">AIRLABS_API_KEY</span>. You can still
              enter times manually below.
            </span>
          </div>
        )}

        {error && (
          <div className="flex flex-col gap-2 rounded-xl border border-rose-500/35 bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-200">
            <p>{error}</p>
            <button
              type="button"
              onClick={openManualMode}
              className="w-fit rounded-lg border border-sky-400/50 bg-sky-500/15 px-2.5 py-1 text-[11px] font-semibold text-sky-200 hover:bg-sky-500/25"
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
              className="rounded-2xl border border-slate-700 px-4 py-3.5 text-sm font-medium text-slate-300 hover:bg-slate-800"
            >
              Cancel
            </button>
          )}
          <button
            type="submit"
            disabled={isSubmitting}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-2xl bg-sky-500 px-5 py-3.5 text-sm font-bold text-slate-950 transition hover:bg-sky-400 disabled:opacity-50"
          >
            {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
            Track Journey
          </button>
        </div>

        <button
          type="button"
          onClick={openManualMode}
          className="mx-auto text-xs font-medium text-slate-400 underline decoration-slate-700 underline-offset-4 transition hover:text-sky-300"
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
        <span className="text-xs font-semibold text-slate-200">
          Enter flight times manually
        </span>
        <button
          type="button"
          onClick={() => {
            setShowManual(false);
            setError(null);
          }}
          className="text-xs font-medium text-sky-400 hover:text-sky-300"
        >
          ← Back to flight numbers
        </button>
      </div>

      {/* Route Presets */}
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
        {ROUTE_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            onClick={() => applyPreset(preset.id)}
            className={`rounded-xl border px-2 py-1.5 text-left transition ${
              preset.id === selectedPresetId
                ? "border-sky-400/70 bg-sky-500/15 text-white"
                : "border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700"
            }`}
          >
            <span className="block text-[9px] font-semibold tracking-wider text-sky-400 uppercase">
              {preset.direction}
            </span>
            <span className="block text-[11px] font-semibold whitespace-nowrap">
              {preset.label}
            </span>
          </button>
        ))}
      </div>

      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => applyPreset(isCustomRoute ? "man-ams-plq" : null)}
          className="text-[11px] text-slate-400 underline decoration-slate-700 underline-offset-2 hover:text-sky-300"
        >
          {isCustomRoute ? "Use MAN ↔ PLQ route" : "Different airports?"}
        </button>

        <div className="grid grid-cols-2 gap-1 rounded-lg border border-slate-800 bg-slate-950 p-0.5 text-[10px] font-semibold">
          <button
            type="button"
            onClick={() => setSeparateTickets(false)}
            className={`rounded px-2 py-1 ${
              !separateTickets ? "bg-sky-500/20 text-sky-200" : "text-slate-400"
            }`}
          >
            Single ticket
          </button>
          <button
            type="button"
            onClick={() => setSeparateTickets(true)}
            className={`rounded px-2 py-1 ${
              separateTickets ? "bg-amber-500/20 text-amber-200" : "text-slate-400"
            }`}
          >
            Separate
          </button>
        </div>
      </div>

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
            className="rounded-2xl border border-slate-800 bg-slate-950/70 p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] text-sky-300 uppercase">
                  Flight {idx + 1}
                </span>
                {!isCustomRoute && (
                  <span className="inline-flex items-center gap-1 text-slate-300">
                    {draft.originIata} <ArrowRight className="h-3 w-3 text-slate-500" />{" "}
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
                  className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="mt-2.5 flex flex-col gap-2">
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
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs uppercase text-white placeholder:normal-case placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
                  />
                  <input
                    type="text"
                    maxLength={3}
                    value={draft.destinationIata}
                    onChange={(e) =>
                      updateDraft(idx, { destinationIata: e.target.value.toUpperCase() })
                    }
                    placeholder="To (e.g. AMS)"
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs uppercase text-white placeholder:normal-case placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
                  />
                </div>
              )}

              <input
                type="text"
                value={draft.flightNumber}
                onChange={(e) =>
                  updateDraft(idx, { flightNumber: e.target.value.toUpperCase() })
                }
                placeholder={idx === 0 ? "Flight number (e.g. KL1072)" : "Flight number (e.g. BT342)"}
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm uppercase text-white placeholder:normal-case placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
              />

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div>
                  <label className="text-[10px] text-slate-400">
                    Departs {draft.originIata || "origin"} ({originTz})
                  </label>
                  <div className="mt-0.5 grid grid-cols-[1.2fr_1fr] gap-1">
                    <input
                      type="date"
                      value={draft.departureDate}
                      onChange={(e) =>
                        updateDraft(idx, { departureDate: e.target.value })
                      }
                      className="min-w-0 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-white focus:border-sky-500 focus:outline-none [color-scheme:dark]"
                    />
                    <input
                      type="time"
                      value={draft.departureTime}
                      onChange={(e) =>
                        updateDraft(idx, { departureTime: e.target.value })
                      }
                      className="min-w-0 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-white focus:border-sky-500 focus:outline-none [color-scheme:dark]"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-[10px] text-slate-400">
                    Arrives {draft.destinationIata || "dest"} ({destTz})
                  </label>
                  <div className="mt-0.5 grid grid-cols-[1.2fr_1fr] gap-1">
                    <input
                      type="date"
                      value={draft.arrivalDate}
                      onChange={(e) =>
                        updateDraft(idx, { arrivalDate: e.target.value })
                      }
                      className="min-w-0 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-white focus:border-sky-500 focus:outline-none [color-scheme:dark]"
                    />
                    <input
                      type="time"
                      value={draft.arrivalTime}
                      onChange={(e) =>
                        updateDraft(idx, { arrivalTime: e.target.value })
                      }
                      className="min-w-0 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-white focus:border-sky-500 focus:outline-none [color-scheme:dark]"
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
                className="inline-flex w-fit items-center gap-1 text-[10px] font-medium text-slate-400 hover:text-sky-300"
              >
                {termOpen ? (
                  <ChevronUp className="h-3 w-3" />
                ) : (
                  <ChevronDown className="h-3 w-3" />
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
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white placeholder:text-slate-500"
                  />
                  <input
                    type="text"
                    value={draft.departureGate ?? ""}
                    onChange={(e) =>
                      updateDraft(idx, { departureGate: e.target.value })
                    }
                    placeholder="Dep gate"
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white placeholder:text-slate-500"
                  />
                  <input
                    type="text"
                    value={draft.arrivalTerminal ?? ""}
                    onChange={(e) =>
                      updateDraft(idx, { arrivalTerminal: e.target.value })
                    }
                    placeholder="Arr terminal"
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white placeholder:text-slate-500"
                  />
                  <input
                    type="text"
                    value={draft.arrivalGate ?? ""}
                    onChange={(e) =>
                      updateDraft(idx, { arrivalGate: e.target.value })
                    }
                    placeholder="Arr gate"
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white placeholder:text-slate-500"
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
            createEmptyLegDraft(prev[prev.length - 1]?.destinationIata ?? "", "", String(Date.now())),
          ])
        }
        className="inline-flex w-fit items-center gap-1 rounded-lg border border-dashed border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:border-sky-500/50"
      >
        <Plus className="h-3 w-3 text-sky-400" />
        Add another flight
      </button>

      {error && (
        <p className="rounded-xl border border-rose-500/35 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
          {error}
        </p>
      )}

      <button
        type="submit"
        className="w-full rounded-2xl bg-sky-500 px-5 py-3 text-sm font-bold text-slate-950 transition hover:bg-sky-400"
      >
        Start Tracking
      </button>
    </form>
  );
}
