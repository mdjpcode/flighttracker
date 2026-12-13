"use client";

import { useState } from "react";
import { ArrowRight, Loader2, Plane, Plus, Trash2, X } from "lucide-react";
import type { FlightLeg, Journey } from "@/lib/types";

interface CustomJourneyModalProps {
  onClose: () => void;
  onCreate: (journey: Journey) => void;
}

export default function CustomJourneyModal({
  onClose,
  onCreate,
}: CustomJourneyModalProps) {
  const [travelerName, setTravelerName] = useState("");
  const [flightInput, setFlightInput] = useState("");
  const [legs, setLegs] = useState<FlightLeg[]>([]);
  const [isLookingUp, setIsLookingUp] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleAddLiveFlight(e: React.FormEvent) {
    e.preventDefault();
    const code = flightInput.trim();
    if (!code) {
      setError("Enter an IATA flight number (e.g., BA117, EK2, AA1).");
      return;
    }

    setError(null);
    setIsLookingUp(true);

    try {
      const res = await fetch(
        `/api/flights?flight=${encodeURIComponent(code)}`
      );
      const data = (await res.json()) as {
        leg?: FlightLeg;
        error?: string;
      };

      if (!res.ok || !data.leg) {
        setError(data.error ?? "Flight not found in AviationStack.");
        return;
      }

      setLegs((prev) => [...prev, data.leg!]);
      setFlightInput("");
    } catch {
      setError("Network error while fetching live flight data.");
    } finally {
      setIsLookingUp(false);
    }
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
          <div>
            <label className="text-xs font-medium text-slate-300">
              Traveler Name
            </label>
            <input
              type="text"
              value={travelerName}
              onChange={(e) => setTravelerName(e.target.value)}
              placeholder="e.g. Alex"
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
            />
          </div>

          <form onSubmit={handleAddLiveFlight}>
            <label className="text-xs font-medium text-slate-300">
              Add Live Flight Leg (IATA Flight Number)
            </label>
            <div className="mt-1 flex gap-2">
              <input
                type="text"
                value={flightInput}
                onChange={(e) => setFlightInput(e.target.value)}
                placeholder="e.g. BA117, EZY801, AA1"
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
              Add flights in order (Leg 1, then Leg 2, etc.) to automatically
              calculate connection risk.
            </p>
          </form>

          {error && (
            <p className="rounded-lg border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-300">
              {error}
            </p>
          )}

          {/* Added Live Legs List */}
          {legs.length > 0 && (
            <div className="flex flex-col gap-2">
              <span className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                Itinerary ({legs.length} {legs.length === 1 ? "leg" : "legs"})
              </span>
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
                      {leg.airline} · {leg.status.replace("_", " ")}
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
