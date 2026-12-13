"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  CloudRain,
  Compass,
  Globe,
  Map as MapIcon,
  Plane,
  Radar,
  Radio,
  Route,
  SlidersHorizontal,
} from "lucide-react";
import { getAirport } from "@/lib/airports";
import {
  assessConnections,
  computeJourneyLegs,
  getWorstConnectionRisk,
} from "@/lib/connectionRisk";
import { computeLegTelemetry } from "@/lib/flightMath";
import { buildPresetJourneys } from "@/lib/mockJourneys";
import type {
  AirportWeather,
  Journey,
  LiveAircraft,
  RadarFrame,
} from "@/lib/types";
import AtcAudioDrawer from "./AtcAudioDrawer";
import CesiumGlobe, { type CameraMode } from "./CesiumGlobe";
import CustomJourneyModal from "./CustomJourneyModal";
import JourneyPanel from "./JourneyPanel";
import TelemetryDock from "./TelemetryDock";

type MobileTab = "journey" | "telemetry" | "atc";
type SheetHeight = "collapsed" | "half" | "expanded";

export default function FlightTrackerApp() {
  const [journeys, setJourneys] = useState<Journey[]>(() => buildPresetJourneys());
  const [selectedJourneyId, setSelectedJourneyId] = useState<string>(
    () => journeys[0].id
  );
  const [activeLegId, setActiveLegId] = useState<string>(
    () => journeys[0].legs[0].id
  );
  const [simulatedDelays, setSimulatedDelays] = useState<Record<string, number>>(
    {}
  );
  const [simTick, setSimTick] = useState(0);

  // Map & Layer Controls
  const [cameraMode, setCameraMode] = useState<CameraMode>("globe");
  const [showWeatherRadar, setShowWeatherRadar] = useState(true);
  const [showAirports, setShowAirports] = useState(true);
  const [showLiveRadar, setShowLiveRadar] = useState(false);
  const [showAtcDrawer, setShowAtcDrawer] = useState(false);
  const [showCustomModal, setShowCustomModal] = useState(false);

  // Mobile Sheet Controls
  const [mobileTab, setMobileTab] = useState<MobileTab>("journey");
  const [sheetHeight, setSheetHeight] = useState<SheetHeight>("half");

  // Live API Data
  const [weatherList, setWeatherList] = useState<AirportWeather[]>([]);
  const [radarFrame, setRadarFrame] = useState<RadarFrame | null>(null);
  const [liveAircraft, setLiveAircraft] = useState<LiveAircraft[]>([]);
  const [selectedLiveAircraft, setSelectedLiveAircraft] =
    useState<LiveAircraft | null>(null);
  const [liveStatusNote, setLiveStatusNote] = useState<string | null>(null);
  const [utcClock, setUtcClock] = useState("");

  // Live UTC Clock
  useEffect(() => {
    const updateClock = () => {
      setUtcClock(
        new Date().toLocaleTimeString("en-GB", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          timeZone: "UTC",
        }) + " UTC"
      );
    };
    updateClock();
    const id = setInterval(updateClock, 1000);
    return () => clearInterval(id);
  }, []);

  // Gentle live flight motion simulation
  useEffect(() => {
    const id = setInterval(() => {
      setSimTick((t) => (t + 1) % 600);
    }, 1500);
    return () => clearInterval(id);
  }, []);

  const currentJourney = useMemo(
    () => journeys.find((j) => j.id === selectedJourneyId) ?? journeys[0],
    [journeys, selectedJourneyId]
  );

  const computedLegs = useMemo(
    () => computeJourneyLegs(currentJourney.legs, simulatedDelays),
    [currentJourney.legs, simulatedDelays]
  );

  const connections = useMemo(
    () => assessConnections(computedLegs),
    [computedLegs]
  );

  const worstRisk = useMemo(
    () => getWorstConnectionRisk(connections),
    [connections]
  );

  const activeLeg = useMemo(
    () => computedLegs.find((l) => l.id === activeLegId) ?? computedLegs[0],
    [computedLegs, activeLegId]
  );

  const activeTelemetry = useMemo(() => {
    if (!activeLeg) return null;
    const origin = getAirport(activeLeg.originIata);
    const dest = getAirport(activeLeg.destinationIata);
    if (!origin || !dest) return null;

    const base = activeLeg.status === "in_flight" ? activeLeg.baseProgress : 0.04;
    const animatedProgress = Math.min(0.96, base + simTick * 0.00045);
    return computeLegTelemetry(activeLeg, origin, dest, animatedProgress);
  }, [activeLeg, simTick]);

  const journeyAirportIatas = useMemo(() => {
    const codes = new Set<string>();
    for (const leg of currentJourney.legs) {
      codes.add(leg.originIata);
      codes.add(leg.destinationIata);
    }
    return Array.from(codes);
  }, [currentJourney.legs]);

  // Fetch NOAA METAR weather for airports in the active journey
  useEffect(() => {
    const icaos = journeyAirportIatas
      .map((iata) => getAirport(iata)?.icao)
      .filter((code): code is string => Boolean(code));

    if (icaos.length === 0) return;

    let cancelled = false;
    fetch(`/api/weather?ids=${encodeURIComponent(icaos.join(","))}`)
      .then((res) => res.json())
      .then((data: { weather?: AirportWeather[] }) => {
        if (!cancelled && Array.isArray(data.weather)) {
          setWeatherList(data.weather);
        }
      })
      .catch(() => {
        // Handled cleanly by API route fallback
      });

    return () => {
      cancelled = true;
    };
  }, [journeyAirportIatas]);

  // Fetch RainViewer live radar frame
  useEffect(() => {
    let cancelled = false;
    fetch("/api/radar")
      .then((res) => res.json())
      .then((data: { frame?: RadarFrame | null }) => {
        if (!cancelled && data.frame) {
          setRadarFrame(data.frame);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Fetch OpenSky live ADS-B aircraft when enabled
  useEffect(() => {
    if (!showLiveRadar) {
      return;
    }

    let cancelled = false;
    async function loadOpenSky() {
      try {
        const res = await fetch("/api/opensky?lamin=36&lamax=56&lomin=-12&lomax=12");
        const data = (await res.json()) as {
          aircraft?: LiveAircraft[];
          warning?: string;
        };
        if (cancelled) return;
        setLiveAircraft(Array.isArray(data.aircraft) ? data.aircraft : []);
        setLiveStatusNote(
          data.warning ??
            (data.aircraft?.length
              ? `Live ADS-B: ${data.aircraft.length} aircraft tracked`
              : "No live ADS-B targets in sector")
        );
      } catch {
        if (!cancelled) {
          setLiveStatusNote("Unable to reach OpenSky ADS-B feed.");
        }
      }
    }

    loadOpenSky();
    const interval = setInterval(loadOpenSky, 20_000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [showLiveRadar]);

  const handleToggleLiveRadar = useCallback(() => {
    setShowLiveRadar((prev) => {
      const next = !prev;
      if (!next) {
        setLiveAircraft([]);
        setSelectedLiveAircraft(null);
        setLiveStatusNote(null);
      }
      return next;
    });
  }, []);

  const handleSelectJourney = useCallback(
    (journeyId: string) => {
      setSelectedJourneyId(journeyId);
      const found = journeys.find((j) => j.id === journeyId);
      if (found?.legs[0]) {
        setActiveLegId(found.legs[0].id);
      }
      setSimulatedDelays({});
      setSelectedLiveAircraft(null);
    },
    [journeys]
  );

  const handleCreateCustomJourney = useCallback((journey: Journey) => {
    setJourneys((prev) => [journey, ...prev]);
    setSelectedJourneyId(journey.id);
    setActiveLegId(journey.legs[0].id);
    setSimulatedDelays({});
  }, []);

  const handleChangeSimulatedDelay = useCallback((legId: string, minutes: number) => {
    setSimulatedDelays((prev) => ({ ...prev, [legId]: minutes }));
  }, []);

  const cycleSheetHeight = () => {
    setSheetHeight((prev) =>
      prev === "collapsed" ? "half" : prev === "half" ? "expanded" : "collapsed"
    );
  };

  return (
    <main className="relative h-dvh w-screen overflow-hidden bg-[#040914] text-slate-100 select-none">
      {/* Full-Bleed CesiumJS 3D Globe */}
      <div className="absolute inset-0 z-0">
        <CesiumGlobe
          legs={computedLegs}
          activeLegId={activeLeg?.id ?? ""}
          activeTelemetry={activeTelemetry}
          cameraMode={cameraMode}
          showWeatherRadar={showWeatherRadar}
          showAirports={showAirports}
          showLiveRadar={showLiveRadar}
          radarFrame={radarFrame}
          liveAircraft={liveAircraft}
          onSelectLiveAircraft={setSelectedLiveAircraft}
          onSelectLeg={setActiveLegId}
        />
      </div>

      {/* Top Floating Header Bar */}
      <header className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-2 p-3 lg:px-5 lg:py-3.5">
        {/* Brand */}
        <div className="pointer-events-auto flex items-center gap-2.5 rounded-2xl border border-slate-800/85 bg-slate-950/80 px-3.5 py-2 shadow-xl backdrop-blur-xl">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-sky-500/20 text-sky-400">
            <Plane className="h-4 w-4" />
          </div>
          <div>
            <h1 className="text-xs font-bold tracking-[0.14em] text-white uppercase sm:text-sm">
              AeroFlight 3D
            </h1>
            <p className="hidden text-[10px] text-slate-400 sm:block">
              End-to-End Journey & Connection Tracker
            </p>
          </div>
        </div>

        {/* Desktop Camera + Layer Toolbar */}
        <div className="pointer-events-auto hidden items-center gap-1.5 rounded-2xl border border-slate-800/85 bg-slate-950/80 p-1.5 shadow-xl backdrop-blur-xl lg:flex">
          <ToolbarButton
            id="btn-cam-chase"
            active={cameraMode === "chase"}
            onClick={() => setCameraMode(cameraMode === "chase" ? "globe" : "chase")}
            icon={<Compass className="h-3.5 w-3.5" />}
            label="3D Chase Cam"
          />
          <ToolbarButton
            id="btn-cam-globe"
            active={cameraMode === "globe"}
            onClick={() => setCameraMode("globe")}
            icon={<Globe className="h-3.5 w-3.5" />}
            label="3D Globe"
          />
          <ToolbarButton
            id="btn-cam-2d"
            active={cameraMode === "2d"}
            onClick={() => setCameraMode("2d")}
            icon={<MapIcon className="h-3.5 w-3.5" />}
            label="2D Map"
          />

          <div className="mx-1 h-5 w-px bg-slate-800" />

          <ToolbarButton
            id="btn-layer-weather"
            active={showWeatherRadar}
            onClick={() => setShowWeatherRadar((v) => !v)}
            icon={<CloudRain className="h-3.5 w-3.5" />}
            label="Weather Radar"
          />
          <ToolbarButton
            id="btn-layer-airports"
            active={showAirports}
            onClick={() => setShowAirports((v) => !v)}
            icon={<Plane className="h-3.5 w-3.5" />}
            label="Airports"
          />
          <ToolbarButton
            id="btn-layer-adsb"
            active={showLiveRadar}
            onClick={handleToggleLiveRadar}
            icon={<Radar className="h-3.5 w-3.5" />}
            label="Live ADS-B"
          />
          <ToolbarButton
            id="btn-layer-atc"
            active={showAtcDrawer}
            onClick={() => setShowAtcDrawer((v) => !v)}
            icon={<Radio className="h-3.5 w-3.5" />}
            label="ATC Audio"
          />

          <div className="mx-1 h-5 w-px bg-slate-800" />
          <span className="px-2 font-mono text-xs text-slate-300 tabular-nums">
            {utcClock}
          </span>
        </div>

        {/* Mobile Quick Controls */}
        <div className="pointer-events-auto flex items-center gap-1.5 lg:hidden">
          <button
            type="button"
            id="btn-mobile-chase"
            onClick={() => setCameraMode(cameraMode === "chase" ? "globe" : "chase")}
            className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-2 text-xs font-semibold shadow-lg backdrop-blur-xl transition ${
              cameraMode === "chase"
                ? "border-sky-400/60 bg-sky-500/25 text-sky-100"
                : "border-slate-800/85 bg-slate-950/80 text-slate-200"
            }`}
          >
            {cameraMode === "chase" ? (
              <>
                <Globe className="h-3.5 w-3.5" />
                Globe
              </>
            ) : (
              <>
                <Compass className="h-3.5 w-3.5 text-sky-400" />
                3D Chase
              </>
            )}
          </button>

          <button
            type="button"
            id="btn-mobile-weather"
            onClick={() => setShowWeatherRadar((v) => !v)}
            aria-label="Toggle live weather radar"
            className={`rounded-xl border p-2 shadow-lg backdrop-blur-xl transition ${
              showWeatherRadar
                ? "border-sky-400/60 bg-sky-500/25 text-sky-200"
                : "border-slate-800/85 bg-slate-950/80 text-slate-300"
            }`}
          >
            <CloudRain className="h-4 w-4" />
          </button>

          <button
            type="button"
            id="btn-mobile-adsb"
            onClick={handleToggleLiveRadar}
            aria-label="Toggle live ADS-B radar"
            className={`rounded-xl border p-2 shadow-lg backdrop-blur-xl transition ${
              showLiveRadar
                ? "border-amber-400/60 bg-amber-500/25 text-amber-200"
                : "border-slate-800/85 bg-slate-950/80 text-slate-300"
            }`}
          >
            <Radar className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Live ADS-B Status Pill */}
      {liveStatusNote && (
        <div className="pointer-events-none absolute top-16 left-1/2 z-20 -translate-x-1/2 lg:top-20">
          <div className="rounded-full border border-amber-500/35 bg-slate-950/85 px-3 py-1 text-[11px] font-medium text-amber-200 shadow-lg backdrop-blur-xl">
            {liveStatusNote}
          </div>
        </div>
      )}

      {/* Desktop Left Sidebar: Journey & Connection Tracker */}
      <aside className="pointer-events-auto absolute top-20 bottom-5 left-5 z-20 hidden w-[360px] flex-col overflow-y-auto rounded-2xl border border-slate-800/90 bg-slate-950/82 p-4 shadow-2xl backdrop-blur-xl [scrollbar-width:thin] lg:flex">
        <JourneyPanel
          journeys={journeys}
          selectedJourneyId={selectedJourneyId}
          onSelectJourney={handleSelectJourney}
          legs={computedLegs}
          connections={connections}
          worstRisk={worstRisk}
          activeLegId={activeLeg?.id ?? ""}
          onSelectLeg={setActiveLegId}
          simulatedDelays={simulatedDelays}
          onChangeSimulatedDelay={handleChangeSimulatedDelay}
          onResetDelays={() => setSimulatedDelays({})}
          onOpenCustomModal={() => setShowCustomModal(true)}
        />
      </aside>

      {/* Desktop Top-Right ATC Drawer (Optional) */}
      {showAtcDrawer && (
        <aside className="pointer-events-auto absolute top-20 right-5 z-20 hidden max-h-[calc(100dvh-260px)] w-[350px] overflow-y-auto lg:block">
          <AtcAudioDrawer
            airportIatas={journeyAirportIatas}
            onClose={() => setShowAtcDrawer(false)}
          />
        </aside>
      )}

      {/* Desktop Bottom-Right Telemetry & Weather Dock */}
      <section className="pointer-events-auto absolute right-5 bottom-5 z-20 hidden w-[460px] max-w-[calc(100vw-420px)] lg:block">
        <TelemetryDock
          activeLeg={activeLeg ?? null}
          telemetry={activeTelemetry}
          weatherList={weatherList}
          selectedLiveAircraft={selectedLiveAircraft}
          onClearLiveAircraft={() => setSelectedLiveAircraft(null)}
        />
      </section>

      {/* Mobile Bottom Sheet Drawer */}
      <section
        className={`pointer-events-auto absolute inset-x-0 bottom-0 z-20 flex flex-col rounded-t-3xl border-t border-slate-800/90 bg-slate-950/92 shadow-2xl backdrop-blur-2xl transition-all duration-300 lg:hidden ${
          sheetHeight === "collapsed"
            ? "h-[144px]"
            : sheetHeight === "half"
              ? "h-[52dvh]"
              : "h-[82dvh]"
        }`}
      >
        {/* Sheet Drag / Expand Handle */}
        <button
          type="button"
          onClick={cycleSheetHeight}
          className="flex w-full flex-col items-center pt-2.5 pb-1.5"
          aria-label="Resize bottom panel"
        >
          <span className="h-1 w-10 rounded-full bg-slate-700" />
          <span className="mt-1 inline-flex items-center gap-1 text-[10px] font-medium text-slate-400">
            {sheetHeight === "expanded" ? (
              <>
                <ChevronDown className="h-3 w-3" /> Collapse
              </>
            ) : (
              <>
                <ChevronUp className="h-3 w-3" />{" "}
                {sheetHeight === "collapsed" ? "Expand Journey" : "Full View"}
              </>
            )}
          </span>
        </button>

        {/* Scrollable Tab Body */}
        <div className="flex-1 overflow-y-auto px-4 pb-3 select-text">
          {mobileTab === "journey" && (
            <JourneyPanel
              journeys={journeys}
              selectedJourneyId={selectedJourneyId}
              onSelectJourney={handleSelectJourney}
              legs={computedLegs}
              connections={connections}
              worstRisk={worstRisk}
              activeLegId={activeLeg?.id ?? ""}
              onSelectLeg={setActiveLegId}
              simulatedDelays={simulatedDelays}
              onChangeSimulatedDelay={handleChangeSimulatedDelay}
              onResetDelays={() => setSimulatedDelays({})}
              onOpenCustomModal={() => setShowCustomModal(true)}
            />
          )}

          {mobileTab === "telemetry" && (
            <TelemetryDock
              activeLeg={activeLeg ?? null}
              telemetry={activeTelemetry}
              weatherList={weatherList}
              selectedLiveAircraft={selectedLiveAircraft}
              onClearLiveAircraft={() => setSelectedLiveAircraft(null)}
              compact
            />
          )}

          {mobileTab === "atc" && (
            <AtcAudioDrawer airportIatas={journeyAirportIatas} />
          )}
        </div>

        {/* Mobile Bottom Tab Bar */}
        <nav
          aria-label="Mobile navigation"
          className="grid grid-cols-3 border-t border-slate-800/90 bg-slate-950/95 px-2 py-2"
        >
          <MobileTabButton
            active={mobileTab === "journey"}
            onClick={() => {
              setMobileTab("journey");
              if (sheetHeight === "collapsed") setSheetHeight("half");
            }}
            icon={<Route className="h-4 w-4" />}
            label="Journey"
          />
          <MobileTabButton
            active={mobileTab === "telemetry"}
            onClick={() => {
              setMobileTab("telemetry");
              if (sheetHeight === "collapsed") setSheetHeight("half");
            }}
            icon={<SlidersHorizontal className="h-4 w-4" />}
            label="Telemetry"
          />
          <MobileTabButton
            active={mobileTab === "atc"}
            onClick={() => {
              setMobileTab("atc");
              if (sheetHeight === "collapsed") setSheetHeight("half");
            }}
            icon={<Radio className="h-4 w-4" />}
            label="ATC Audio"
          />
        </nav>
      </section>

      {/* Custom Multi-Leg Journey Modal */}
      {showCustomModal && (
        <CustomJourneyModal
          onClose={() => setShowCustomModal(false)}
          onCreate={handleCreateCustomJourney}
        />
      )}
    </main>
  );
}

function ToolbarButton({
  id,
  active,
  onClick,
  icon,
  label,
}: {
  id: string;
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <button
      id={id}
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium transition ${
        active
          ? "bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/45"
          : "text-slate-300 hover:bg-slate-800/80 hover:text-white"
      }`}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

function MobileTabButton({
  active,
  onClick,
  icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex flex-col items-center gap-0.5 rounded-xl py-1 text-[11px] font-medium transition ${
        active ? "text-sky-400" : "text-slate-400 hover:text-slate-200"
      }`}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}
