"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowDownUp,
  ArrowRight,
  Loader2,
  Plane,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import type { FlightLeg, Journey } from "@/lib/types";

interface CustomJourneyModalProps {
  onClose: () => void;
  onCreate: (journey: Journey) => void;
  aviationStackConfigured?: boolean;
}

function formatShortLocal(isoUtc: string, timeZone?: string): string {
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) return "—";
  try {
    return date.toLocaleString("en-GB", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: timeZone || "UTC",
    });
  } catch {
    return date.toLocaleString("en-GB", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "UTC",
    });
  }
}

export default function CustomJourneyModal({
  onClose,
  onCreate,
  aviationStackConfigured = true,
}: CustomJourneyModalProps) {
  const [travelerName, setTravelerName] = useState("");
  const [flightInput, setFlightInput] = useState("");
  const [legs, setLegs] = useState<FlightLeg[]>([]);
  const [isLookingUp, setIsLookingUp] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);

  // Allow Escape key to close modal
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const hasOrderIssue = legs.some((leg, i) => {
    if (i === 0) return false;
    const prev = legs[i - 1];
    return (
      new Date(leg.scheduledDepartureUtc).getTime() <
      new Date(prev.scheduledDepartureUtc).getTime()
    );
  });

  const hasAirportGap = legs.some((leg, i) => {
    if (i === 0) return false;
    return legs[i - 1].destinationIata !== leg.originIata;
  });

  async function handleAddLiveFlight(e: React.FormEvent) {
    e.preventDefault();
    const code = flightInput.trim();
    if (!code) {
      setError("Enter an IATA (e.g. BA117, U2801, AA1) or ICAO (e.g. BAW117, EZY801) flight number.");
      return;
    }

    setError(null);
    setWarning(null);
    setIsLookingUp(true);

    try {
      const res = await fetch(
        `/api/flights?flight=${encodeURIComponent(code)}`
      );
      const text = await res.text();
      let data: { leg?: FlightLeg; error?: string; warning?: string } = {};
      try {
        data = JSON.parse(text) as typeof data;
      } catch {
        setError(`Server returned an unexpected response (HTTP ${res.status}).`);
        return;
      }

      if (!res.ok || !data.leg) {
        setError(data.error ?? `Flight lookup failed (HTTP ${res.status}).`);
        return;
      }

      const incoming = data.leg;
      const isDuplicate = legs.some(
        (existing) =>
          existing.flightNumber === incoming.flightNumber &&
          existing.scheduledDepartureUtc === incoming.scheduledDepartureUtc
      );
      if (isDuplicate) {
        setError(`${incoming.flightNumber} is already in this itinerary.`);
        return;
      }

      setLegs((prev) => [...prev, incoming]);
      if (data.warning) setWarning(data.warning);
      setFlightInput("");
    } catch {
      setError("Network error while fetching live flight data. Check your connection.");
    } finally {
      setIsLookingUp(false);
    }
  }

  function handleSortByTime() {
    setLegs((prev) =>
      [...prev].sort(
        (a, b) =>
          new Date(a.scheduledDepartureUtc).getTime() -
          new Date(b.scheduledDepartureUtc).getTime()
      )
    );
  }

  function handleRemoveLeg(legId: string) {
    setLegs((prev) => prev.filter((l) => l.id !== legId));
  }

  function handleStartTracking() {
    if (legs.length === 0) {
      setError("Add at least one live flight to start tracking.");
      return;
    }

    const cleanName = travelerName.trim() || "Tracked";
    const routeCodes = [
      legs[0].originIata,
      ...legs.map((l) => l.destinationIata),
    ];

    const journey: Journey = {
      id: `journey-${Date.now()}`,
      travelerName: cleanName,
      title: `${cleanName}'s Journey`,
      subtitle: routeCodes.join(" → "),
      legs,
    };

    onCreate(journey);
    onClose();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="custom-journey-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-2xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Plane className="h-4 w-4 text-sky-400" />
            <h2
              id="custom-journey-title"
              className="text-base font-semibold text-white"
            >
              Track Live Multi-Leg Journey
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 flex flex-col gap-3.5">
          {!aviationStackConfigured && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-950/40 px-3 py-2 text-xs text-amber-200">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span>
                Add <span className="font-semibold">AVIATIONSTACK_API_KEY</span> or{" "}
                <span className="font-semibold">AIRLABS_API_KEY</span> in Vercel
                Environment Variables (or <span className="font-mono">.env.local</span>)
                and redeploy to look up live flights.
              </span>
            </div>
          )}

          <div>
            <label
              htmlFor="traveler-name-input"
              className="text-xs font-medium text-slate-300"
            >
              Traveler Name
            </label>
            <input
              id="traveler-name-input"
              type="text"
              value={travelerName}
              onChange={(e) => setTravelerName(e.target.value)}
              placeholder="e.g. Alex"
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
            />
          </div>

          <form onSubmit={handleAddLiveFlight}>
            <label
              htmlFor="flight-code-input"
              className="text-xs font-medium text-slate-300"
            >
              Add Live Flight Leg (IATA or ICAO)
            </label>
            <div className="mt-1 flex gap-2">
              <input
                id="flight-code-input"
                type="text"
                value={flightInput}
                onChange={(e) => setFlightInput(e.target.value)}
                placeholder="e.g. BA117, U2801, EZY801"
                autoComplete="off"
                autoCapitalize="characters"
                className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={isLookingUp}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 disabled:opacity-50"
              >
                {isLookingUp ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Plus className="h-3.5 w-3.5" />
                )}
                Add Leg
              </button>
            </div>
            <p className="mt-1 text-[11px] text-slate-400">
              Supports passenger IATA codes (U2801, FR123, BA117) and ICAO callsigns
              (EZY801, RYR123, BAW117).
            </p>
          </form>

          {error && (
            <p className="rounded-lg border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-300">
              {error}
            </p>
          )}

          {warning && (
            <p className="rounded-lg border border-amber-500/30 bg-amber-950/40 px-3 py-2 text-xs text-amber-200">
              {warning}
            </p>
          )}

          {legs.length > 0 && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                  Itinerary ({legs.length} {legs.length === 1 ? "leg" : "legs"})
                </span>
                {hasOrderIssue && (
                  <button
                    type="button"
                    onClick={handleSortByTime}
                    className="inline-flex items-center gap-1 rounded-md border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-200 hover:bg-sky-500/25"
                  >
                    <ArrowDownUp className="h-3 w-3" />
                    Sort by time
                  </button>
                )}
              </div>

              {(hasOrderIssue || hasAirportGap) && (
                <p className="rounded-lg border border-amber-500/30 bg-amber-950/35 px-2.5 py-1.5 text-[11px] text-amber-200">
                  {hasOrderIssue
                    ? "Legs appear out of chronological order."
                    : "Consecutive legs use different airports (self-transfer ground transport will be factored in)."}
                </p>
              )}

              {legs.map((leg, index) => (
                <div
                  key={leg.id}
                  className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/80 px-3 py-2.5"
                >
                  <div>
                    <div className="flex items-center gap-2 text-xs font-semibold text-white">
                      <span className="text-sky-400">Leg {index + 1}</span>
                      <span>{leg.flightNumber}</span>
                      <span className="text-slate-400">
                        {leg.originIata}{" "}
                        <ArrowRight className="inline h-3 w-3" />{" "}
                        {leg.destinationIata}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      {formatShortLocal(leg.scheduledDepartureUtc, leg.originTimezone)}{" "}
                      · {leg.status.replace("_", " ")}
                      {leg.delayMinutes > 0 ? ` (+${leg.delayMinutes}m)` : ""}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemoveLeg(leg.id)}
                    className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-rose-300"
                    aria-label={`Remove ${leg.flightNumber}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="mt-1 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleStartTracking}
              disabled={legs.length === 0}
              className="rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Start Tracking
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
