"use client";

import { useState } from "react";
import { CheckCircle2, Loader2, Plane, Search, X } from "lucide-react";
import { getAirport, listAirports } from "@/lib/airports";
import type { FlightLeg, Journey } from "@/lib/types";

interface CustomJourneyModalProps {
  onClose: () => void;
  onCreate: (journey: Journey) => void;
}

export default function CustomJourneyModal({
  onClose,
  onCreate,
}: CustomJourneyModalProps) {
  const airports = listAirports();
  const [travelerName, setTravelerName] = useState("Jordan");
  const [origin, setOrigin] = useState("LHR");
  const [layover, setLayover] = useState("DXB");
  const [destination, setDestination] = useState("SIN");
  const [flight1, setFlight1] = useState("EK 4");
  const [flight2, setFlight2] = useState("EK 354");
  const [layoverMinutes, setLayoverMinutes] = useState(75);
  const [terminalChange, setTerminalChange] = useState(false);

  const [liveLeg1, setLiveLeg1] = useState<FlightLeg | null>(null);
  const [liveLeg2, setLiveLeg2] = useState<FlightLeg | null>(null);
  const [lookupLoading, setLookupLoading] = useState<1 | 2 | null>(null);
  const [lookupNotice, setLookupNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleLookupLeg(legNum: 1 | 2) {
    const rawCode = legNum === 1 ? flight1 : flight2;
    if (!rawCode.trim()) {
      setError(`Enter a flight number for Leg ${legNum} first (e.g., BA117).`);
      return;
    }

    setError(null);
    setLookupNotice(null);
    setLookupLoading(legNum);

    try {
      const res = await fetch(
        `/api/flights?flight=${encodeURIComponent(rawCode.trim())}`
      );
      const data = (await res.json()) as {
        leg?: FlightLeg;
        source?: string;
        error?: string;
      };

      if (!res.ok || !data.leg) {
        setError(data.error ?? "Could not look up flight.");
        return;
      }

      const leg = data.leg;
      if (legNum === 1) {
        setLiveLeg1(leg);
        setFlight1(leg.flightNumber);
        if (getAirport(leg.originIata)) setOrigin(leg.originIata);
        if (getAirport(leg.destinationIata)) setLayover(leg.destinationIata);
      } else {
        setLiveLeg2(leg);
        setFlight2(leg.flightNumber);
        if (getAirport(leg.originIata)) setLayover(leg.originIata);
        if (getAirport(leg.destinationIata)) setDestination(leg.destinationIata);
      }

      setLookupNotice(
        `Loaded live ${leg.flightNumber} (${leg.originIata} → ${leg.destinationIata}) from AviationStack.`
      );
    } catch {
      setError("Network error while looking up live flight data.");
    } finally {
      setLookupLoading(null);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const resolvedOrigin = liveLeg1?.originIata ?? origin;
    const resolvedLayover = liveLeg1?.destinationIata ?? liveLeg2?.originIata ?? layover;
    const resolvedDest = liveLeg2?.destinationIata ?? destination;

    if (
      resolvedOrigin === resolvedLayover ||
      resolvedLayover === resolvedDest ||
      resolvedOrigin === resolvedDest
    ) {
      setError("Origin, layover, and destination airports must be different.");
      return;
    }
    if (!liveLeg1 && !liveLeg2 && (layoverMinutes < 15 || layoverMinutes > 720)) {
      setError("Layover duration must be between 15 and 720 minutes.");
      return;
    }

    const now = Date.now();
    const leg1Start = new Date(now - 180 * 60_000).toISOString();
    const leg1End = new Date(now + 120 * 60_000).toISOString();
    const leg2Start = new Date(now + (120 + layoverMinutes) * 60_000).toISOString();
    const leg2End = new Date(
      now + (120 + layoverMinutes + 360) * 60_000
    ).toISOString();

    const id = `custom-${Date.now()}`;
    const cleanName = travelerName.trim() || "Traveler";

    const builtLeg1: FlightLeg = liveLeg1
      ? { ...liveLeg1, id: `${id}-leg1` }
      : {
          id: `${id}-leg1`,
          flightNumber: flight1.trim().toUpperCase() || "FL 101",
          callsign: (flight1.trim() || "FLT101").replace(/\s+/g, ""),
          airline: "Tracked Carrier",
          aircraft: "Boeing 787-9",
          registration: "G-ZBKA",
          originIata: origin,
          destinationIata: layover,
          scheduledDepartureUtc: leg1Start,
          scheduledArrivalUtc: leg1End,
          departureTerminal: "Terminal 2",
          departureGate: "A14",
          arrivalTerminal: "Terminal 1",
          arrivalGate: "B10",
          status: "in_flight",
          delayMinutes: 0,
          baseProgress: 0.58,
          cruiseAltitudeFt: 38000,
          cruiseSpeedKts: 490,
        };

    const builtLeg2: FlightLeg = liveLeg2
      ? { ...liveLeg2, id: `${id}-leg2` }
      : {
          id: `${id}-leg2`,
          flightNumber: flight2.trim().toUpperCase() || "FL 202",
          callsign: (flight2.trim() || "FLT202").replace(/\s+/g, ""),
          airline: "Connecting Carrier",
          aircraft: "Airbus A350-900",
          registration: "9V-SMA",
          originIata: layover,
          destinationIata: destination,
          scheduledDepartureUtc: leg2Start,
          scheduledArrivalUtc: leg2End,
          departureTerminal: terminalChange ? "Terminal 3" : "Terminal 1",
          departureGate: "C22",
          arrivalTerminal: "Terminal 1",
          arrivalGate: "D08",
          status: "scheduled",
          delayMinutes: 0,
          baseProgress: 0,
          cruiseAltitudeFt: 39000,
          cruiseSpeedKts: 495,
        };

    const journey: Journey = {
      id,
      travelerName: cleanName,
      title: `${cleanName}'s Trip`,
      subtitle: `${builtLeg1.originIata} → ${builtLeg1.destinationIata} → ${builtLeg2.destinationIata}`,
      legs: [builtLeg1, builtLeg2],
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
              Track Multi-Leg Journey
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

        <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-3">
          <div>
            <label className="text-xs font-medium text-slate-300">
              Traveler Name
            </label>
            <input
              type="text"
              value={travelerName}
              onChange={(e) => setTravelerName(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
            />
          </div>

          {/* Flight Numbers + AviationStack Live Lookup */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label className="text-xs font-medium text-slate-300">
                Leg 1 Flight #
              </label>
              <div className="mt-1 flex gap-1.5">
                <input
                  type="text"
                  value={flight1}
                  onChange={(e) => {
                    setFlight1(e.target.value);
                    setLiveLeg1(null);
                  }}
                  placeholder="BA117"
                  className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => handleLookupLeg(1)}
                  disabled={lookupLoading !== null}
                  title="Lookup live status via AviationStack"
                  className="inline-flex shrink-0 items-center justify-center rounded-lg border border-sky-500/40 bg-sky-500/15 px-2.5 text-xs font-medium text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
                >
                  {lookupLoading === 1 ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : liveLeg1 ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <Search className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>

            <div>
              <label className="text-xs font-medium text-slate-300">
                Leg 2 Flight #
              </label>
              <div className="mt-1 flex gap-1.5">
                <input
                  type="text"
                  value={flight2}
                  onChange={(e) => {
                    setFlight2(e.target.value);
                    setLiveLeg2(null);
                  }}
                  placeholder="AA1"
                  className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => handleLookupLeg(2)}
                  disabled={lookupLoading !== null}
                  title="Lookup live status via AviationStack"
                  className="inline-flex shrink-0 items-center justify-center rounded-lg border border-sky-500/40 bg-sky-500/15 px-2.5 text-xs font-medium text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
                >
                  {lookupLoading === 2 ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : liveLeg2 ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <Search className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>
          </div>

          {lookupNotice && (
            <p className="rounded-lg border border-emerald-500/30 bg-emerald-950/40 px-2.5 py-1.5 text-xs text-emerald-300">
              {lookupNotice}
            </p>
          )}

          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="text-xs font-medium text-slate-300">Origin</label>
              <select
                value={origin}
                onChange={(e) => setOrigin(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
              >
                {airports.map((a) => (
                  <option key={a.iata} value={a.iata}>
                    {a.iata} ({a.city})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-xs font-medium text-slate-300">
                Connection
              </label>
              <select
                value={layover}
                onChange={(e) => setLayover(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
              >
                {airports.map((a) => (
                  <option key={a.iata} value={a.iata}>
                    {a.iata} ({a.city})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-xs font-medium text-slate-300">
                Destination
              </label>
              <select
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
              >
                {airports.map((a) => (
                  <option key={a.iata} value={a.iata}>
                    {a.iata} ({a.city})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium text-slate-300">
                Scheduled Layover (min)
              </label>
              <input
                type="number"
                min={15}
                max={720}
                value={layoverMinutes}
                onChange={(e) => setLayoverMinutes(Number(e.target.value))}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
              />
            </div>
            <div className="flex items-end pb-2">
              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={terminalChange}
                  onChange={(e) => setTerminalChange(e.target.checked)}
                  className="h-4 w-4 rounded accent-sky-400"
                />
                Requires terminal change
              </label>
            </div>
          </div>

          {error && <p className="text-xs text-rose-400">{error}</p>}

          <div className="mt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400"
            >
              Start Tracking
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
