"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  CloudRain,
  Compass,
  Crosshair,
  Globe,
  Map as MapIcon,
  Pause,
  Plane,
  Play,
  Radar,
  Route,
  ShieldAlert,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { resolveAirport } from "@/lib/airports";
import {
  assessConnections,
  computeJourneyLegs,
  getWorstConnectionRisk,
} from "@/lib/connectionRisk";
import { computeLegTelemetry } from "@/lib/flightMath";
import { sanitizeSavedJourneys } from "@/lib/storage";
import type {
  AircraftEnrichment,
  Airport,
  AirportDisruption,
  AirportWeather,
  AirspaceHazard,
  FlightLeg,
  HealthStatus,
  Journey,
  LiveAircraft,
  RadarFrame,
} from "@/lib/types";
import CesiumGlobe, { type CameraMode } from "./CesiumGlobe";
import CustomJourneyModal from "./CustomJourneyModal";
import ErrorBoundary from "./ErrorBoundary";
import JourneyPanel from "./JourneyPanel";
import TelemetryDock from "./TelemetryDock";

type MobileTab = "journey" | "telemetry";
type SheetHeight = "collapsed" | "half" | "expanded";

interface StatusBanner {
  tone: "info" | "warning" | "error";
  message: string;
}

const STORAGE_KEY = "aeroflight3d.journeys.v1";

export default function FlightTrackerApp() {
  const [journeys, setJourneys] = useState<Journey[]>([]);
  const [selectedJourneyId, setSelectedJourneyId] = useState<string | null>(null);
  const [activeLegId, setActiveLegId] = useState<string>("");
  const [isRefreshing, setIsRefreshing] = useState(false);
  const hasHydratedRef = useRef(false);

  // Map & Layer Controls
  const [cameraMode, setCameraMode] = useState<CameraMode>("globe");
  const [recenterSignal, setRecenterSignal] = useState(0);
  const [showWeatherRadar, setShowWeatherRadar] = useState(true);
  const [showHazards, setShowHazards] = useState(false);
  const [showAirports, setShowAirports] = useState(true);
  const [showLiveRadar, setShowLiveRadar] = useState(false);
  const [showCustomModal, setShowCustomModal] = useState(false);

  // Mobile Sheet Controls
  const [mobileTab, setMobileTab] = useState<MobileTab>("journey");
  const [sheetHeight, setSheetHeight] = useState<SheetHeight>("half");

  // Live API Data & Explicit Status Feedback
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [weatherList, setWeatherList] = useState<AirportWeather[]>([]);
  const [weatherError, setWeatherError] = useState<string | null>(null);
  const [radarFrames, setRadarFrames] = useState<RadarFrame[]>([]);
  const [radarFrameIndex, setRadarFrameIndex] = useState(0);
  const [isRadarPlaying, setIsRadarPlaying] = useState(false);
  const [hazards, setHazards] = useState<AirspaceHazard[]>([]);
  const [disruptions, setDisruptions] = useState<AirportDisruption[]>([]);
  const [enrichmentCache, setEnrichmentCache] = useState<Record<string, AircraftEnrichment | null>>({});
  const [enrichmentLoadingKey, setEnrichmentLoadingKey] = useState<string | null>(null);
  const [liveAircraft, setLiveAircraft] = useState<LiveAircraft[]>([]);
  const [selectedLiveAircraft, setSelectedLiveAircraft] =
    useState<LiveAircraft | null>(null);
  const [liveStatusNote, setLiveStatusNote] = useState<string | null>(null);
  const [banner, setBanner] = useState<StatusBanner | null>(null);
  const [mapWarning, setMapWarning] = useState<string | null>(null);
  const [utcClock, setUtcClock] = useState("");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const lastNowUpdateRef = useRef(0);

  // 1. Load & sanitize saved live journeys from localStorage AFTER mount
  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => {
      if (cancelled) return;
      try {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as unknown;
          const sanitized = sanitizeSavedJourneys(parsed);
          if (sanitized.length > 0) {
            setJourneys(sanitized);
            setSelectedJourneyId(sanitized[0].id);
            setActiveLegId(sanitized[0].legs[0]?.id ?? "");
          }
        }
      } catch {
        setBanner({
          tone: "warning",
          message: "Saved trips could not be read from browser storage and were reset.",
        });
      } finally {
        hasHydratedRef.current = true;
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // 2. Persist journeys only AFTER initial hydration so mount never wipes localStorage
  useEffect(() => {
    if (!hasHydratedRef.current) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(journeys));
    } catch {
      // Storage quota or private browsing restriction
    }
  }, [journeys]);

  // 3. Check server-side integration health (boolean flags only, zero secrets)
  useEffect(() => {
    let cancelled = false;
    fetch("/api/health")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: HealthStatus | null) => {
        if (!cancelled && data) {
          setHealth(data);
        }
      })
      .catch(() => {
        // Non-fatal; individual endpoints will report explicit errors if unreachable
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // 4. Live UTC clock + throttled-tab-safe minute refresh of real-time progress
  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      setUtcClock(
        now.toLocaleTimeString("en-GB", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          timeZone: "UTC",
        }) + " UTC"
      );
      if (now.getTime() - lastNowUpdateRef.current >= 60_000) {
        lastNowUpdateRef.current = now.getTime();
        setNowMs(now.getTime());
      }
    };
    updateClock();
    const id = setInterval(updateClock, 1000);
    return () => clearInterval(id);
  }, []);

  const currentJourney = useMemo(
    () => journeys.find((j) => j.id === selectedJourneyId) ?? null,
    [journeys, selectedJourneyId]
  );

  // Backfill missing global airport coordinates for older saved journeys
  useEffect(() => {
    if (!currentJourney) return;
    const missingCodes = new Set<string>();
    for (const leg of currentJourney.legs) {
      if (!resolveAirport(leg.originIata, leg)) missingCodes.add(leg.originIata);
      if (!resolveAirport(leg.destinationIata, leg)) missingCodes.add(leg.destinationIata);
    }
    if (missingCodes.size === 0) return;

    let cancelled = false;
    fetch(
      `/api/airports?codes=${encodeURIComponent(Array.from(missingCodes).join(","))}`
    )
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { airports?: Record<string, Airport> } | null) => {
        if (cancelled || !data?.airports || Object.keys(data.airports).length === 0) {
          return;
        }
        const resolved = data.airports;
        setJourneys((prev) =>
          prev.map((j) =>
            j.id !== currentJourney.id
              ? j
              : {
                  ...j,
                  legs: j.legs.map((leg) => ({
                    ...leg,
                    originAirport: leg.originAirport ?? resolved[leg.originIata],
                    destinationAirport:
                      leg.destinationAirport ?? resolved[leg.destinationIata],
                  })),
                }
          )
        );
      })
      .catch(() => {
        // Handled by per-leg missing coordinates indicator
      });

    return () => {
      cancelled = true;
    };
  }, [currentJourney]);

  const computedLegs = useMemo(() => {
    if (!currentJourney) return [];
    try {
      return computeJourneyLegs(currentJourney.legs, nowMs);
    } catch {
      return [];
    }
  }, [currentJourney, nowMs]);

  const connections = useMemo(() => {
    try {
      return assessConnections(computedLegs);
    } catch {
      return [];
    }
  }, [computedLegs]);

  const worstRisk = useMemo(
    () => getWorstConnectionRisk(connections),
    [connections]
  );

  const activeLeg = useMemo(
    () => computedLegs.find((l) => l.id === activeLegId) ?? computedLegs[0] ?? null,
    [computedLegs, activeLegId]
  );

  const activeTelemetry = useMemo(() => {
    if (!activeLeg) return null;
    const origin = resolveAirport(activeLeg.originIata, activeLeg);
    const dest = resolveAirport(activeLeg.destinationIata, activeLeg);
    if (!origin || !dest) return null;

    return computeLegTelemetry(activeLeg, origin, dest, activeLeg.progress);
  }, [activeLeg]);

  const journeyAirportIcaos = useMemo(() => {
    if (!currentJourney) return [];
    const icaos = new Set<string>();
    for (const leg of currentJourney.legs) {
      const originIcao = resolveAirport(leg.originIata, leg)?.icao;
      const destIcao = resolveAirport(leg.destinationIata, leg)?.icao;
      if (originIcao) icaos.add(originIcao);
      if (destIcao) icaos.add(destIcao);
    }
    return Array.from(icaos).slice(0, 10);
  }, [currentJourney]);

  // 5. Fetch live NOAA METAR weather for airports in the active journey
  useEffect(() => {
    if (journeyAirportIcaos.length === 0) {
      return;
    }

    let cancelled = false;
    fetch(`/api/weather?ids=${encodeURIComponent(journeyAirportIcaos.join(","))}`)
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as {
          weather?: AirportWeather[];
          error?: string;
        };
        if (cancelled) return;
        if (!res.ok) {
          setWeatherList([]);
          setWeatherError(data.error ?? `Live weather unavailable (HTTP ${res.status}).`);
          return;
        }
        setWeatherList(Array.isArray(data.weather) ? data.weather : []);
        setWeatherError(
          Array.isArray(data.weather) && data.weather.length === 0
            ? "No recent NOAA METAR reports available for these airports."
            : null
        );
      })
      .catch(() => {
        if (!cancelled) {
          setWeatherList([]);
          setWeatherError("Network error while loading live NOAA METAR weather.");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [journeyAirportIcaos]);

  // 6. Fetch RainViewer live radar frames (up to 12 past frames for animation)
  useEffect(() => {
    let cancelled = false;
    fetch("/api/radar")
      .then((res) => res.json())
      .then((data: { frame?: RadarFrame | null; frames?: RadarFrame[]; warning?: string }) => {
        if (cancelled) return;
        const list =
          Array.isArray(data.frames) && data.frames.length > 0
            ? data.frames
            : data.frame
              ? [data.frame]
              : [];
        if (list.length > 0) {
          setRadarFrames(list);
          setRadarFrameIndex(list.length - 1);
        } else if (data.warning) {
          setBanner((prev) => prev ?? { tone: "warning", message: data.warning! });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setBanner((prev) =>
            prev ?? {
              tone: "warning",
              message: "Live RainViewer precipitation radar could not be loaded.",
            }
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // 6b. Cycle RainViewer frames while playback is enabled
  useEffect(() => {
    if (!isRadarPlaying || !showWeatherRadar || radarFrames.length < 2) {
      return;
    }
    const id = setInterval(() => {
      setRadarFrameIndex((prev) => (prev + 1) % radarFrames.length);
    }, 1500);
    return () => clearInterval(id);
  }, [isRadarPlaying, showWeatherRadar, radarFrames.length]);

  const activeRadarFrame = radarFrames[radarFrameIndex] ?? radarFrames[radarFrames.length - 1] ?? null;

  // 6c. Fetch global NOAA SIGMET airspace hazards when layer is enabled
  useEffect(() => {
    if (!showHazards) return;
    let cancelled = false;
    fetch("/api/hazards")
      .then((res) => res.json())
      .then((data: { hazards?: AirspaceHazard[]; warning?: string }) => {
        if (cancelled) return;
        setHazards(Array.isArray(data.hazards) ? data.hazards : []);
        if (data.warning) {
          setBanner((prev) => prev ?? { tone: "warning", message: data.warning! });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setBanner((prev) =>
            prev ?? {
              tone: "warning",
              message: "NOAA SIGMET airspace hazards could not be loaded.",
            }
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [showHazards]);

  // 6d. Fetch live FAA NAS Status disruptions for airports in the active journey
  const journeyAirportIatas = useMemo(() => {
    if (!currentJourney) return [];
    const set = new Set<string>();
    for (const leg of currentJourney.legs) {
      if (leg.originIata) set.add(leg.originIata);
      if (leg.destinationIata) set.add(leg.destinationIata);
    }
    return Array.from(set).slice(0, 12);
  }, [currentJourney]);

  useEffect(() => {
    if (journeyAirportIatas.length === 0) return;
    let cancelled = false;
    fetch(`/api/disruptions?codes=${encodeURIComponent(journeyAirportIatas.join(","))}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { disruptions?: AirportDisruption[] } | null) => {
        if (cancelled) return;
        setDisruptions(Array.isArray(data?.disruptions) ? data.disruptions : []);
      })
      .catch(() => {
        // Non-fatal; journey tracker continues cleanly without FAA feed
      });
    return () => {
      cancelled = true;
    };
  }, [journeyAirportIatas]);

  // 6e. Fetch Planespotters.net photo + adsbdb metadata for selected aircraft or active leg
  const enrichmentTarget = useMemo(() => {
    if (selectedLiveAircraft) {
      const hex = selectedLiveAircraft.icao24?.trim().toUpperCase() || undefined;
      const callsign = selectedLiveAircraft.callsign?.trim().toUpperCase() || undefined;
      const reg = selectedLiveAircraft.registration?.trim().toUpperCase() || undefined;
      const key = `live:${hex ?? ""}|${reg ?? ""}|${callsign ?? ""}`;
      return { key, hex, reg, callsign };
    }
    if (activeLeg) {
      const hex = activeLeg.icao24?.trim().toUpperCase() || activeLeg.livePosition?.icao24 || undefined;
      const reg =
        activeLeg.registration && activeLeg.registration !== "N/A"
          ? activeLeg.registration.trim().toUpperCase()
          : undefined;
      const callsign = activeLeg.callsign?.trim().toUpperCase() || undefined;
      if (!hex && !reg && !callsign) return null;
      const key = `leg:${hex ?? ""}|${reg ?? ""}|${callsign ?? ""}`;
      return { key, hex, reg, callsign };
    }
    return null;
  }, [selectedLiveAircraft, activeLeg]);

  useEffect(() => {
    if (!enrichmentTarget) return;
    const { key, hex, reg, callsign } = enrichmentTarget;
    if (key in enrichmentCache) return;

    const query = new URLSearchParams();
    if (hex) query.set("hex", hex);
    if (reg) query.set("reg", reg);
    if (callsign) query.set("callsign", callsign);
    if (!query.toString()) return;

    let cancelled = false;
    Promise.resolve()
      .then(() => {
        if (!cancelled) setEnrichmentLoadingKey(key);
        return fetch(`/api/aircraft?${query.toString()}`);
      })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { enrichment?: AircraftEnrichment | null } | null) => {
        if (cancelled) return;
        setEnrichmentCache((prev) => ({ ...prev, [key]: data?.enrichment ?? null }));
      })
      .catch(() => {
        if (!cancelled) {
          setEnrichmentCache((prev) => ({ ...prev, [key]: null }));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setEnrichmentLoadingKey((prev) => (prev === key ? null : prev));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [enrichmentTarget, enrichmentCache]);

  const activeEnrichment = enrichmentTarget ? (enrichmentCache[enrichmentTarget.key] ?? null) : null;
  const activeEnrichmentLoading = enrichmentTarget
    ? enrichmentLoadingKey === enrichmentTarget.key
    : false;

  // 7. Fetch OpenSky live ADS-B aircraft when enabled
  useEffect(() => {
    if (!showLiveRadar) {
      return;
    }

    let cancelled = false;
    async function loadOpenSky() {
      try {
        const res = await fetch("/api/opensky?lamin=36&lamax=56&lomin=-12&lomax=12");
        const data = (await res.json().catch(() => ({}))) as {
          aircraft?: LiveAircraft[];
          warning?: string;
        };
        if (cancelled) return;
        const list = Array.isArray(data.aircraft) ? data.aircraft : [];
        setLiveAircraft(list);
        setLiveStatusNote(
          data.warning ??
            (list.length
              ? `Live ADS-B: ${list.length} aircraft tracked`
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
      setActiveLegId(found?.legs[0]?.id ?? "");
      setSelectedLiveAircraft(null);
      setWeatherList([]);
      setWeatherError(null);
      setDisruptions([]);
      setBanner(null);
    },
    [journeys]
  );

  const handleCreateJourney = useCallback((journey: Journey) => {
    setJourneys((prev) => [journey, ...prev]);
    setSelectedJourneyId(journey.id);
    setActiveLegId(journey.legs[0]?.id ?? "");
    setWeatherList([]);
    setWeatherError(null);
    setDisruptions([]);
    setBanner(null);
  }, []);

  const handleDeleteJourney = useCallback((journeyId: string) => {
    setJourneys((prev) => {
      const remaining = prev.filter((j) => j.id !== journeyId);
      const next = remaining[0] ?? null;
      setSelectedJourneyId(next?.id ?? null);
      setActiveLegId(next?.legs[0]?.id ?? "");
      if (!next) {
        setWeatherList([]);
        setWeatherError(null);
        setDisruptions([]);
      }
      return remaining;
    });
  }, []);

  const handleRefreshJourney = useCallback(async () => {
    if (!currentJourney) return;
    setIsRefreshing(true);
    setBanner(null);

    const failures: string[] = [];
    const warnings: string[] = [];
    const sourcesUsed = new Set<string>();
    let updatedCount = 0;

    try {
      const refreshedLegs: FlightLeg[] = await Promise.all(
        currentJourney.legs.map(async (leg) => {
          try {
            const res = await fetch(
              `/api/flights?flight=${encodeURIComponent(leg.flightNumber)}&refresh=1`
            );
            const data = (await res.json().catch(() => ({}))) as {
              leg?: FlightLeg;
              source?: string;
              livePositionSource?: string;
              error?: string;
              warning?: string;
            };
            if (res.ok && data.leg) {
              updatedCount += 1;
              if (data.source?.startsWith("airlabs")) sourcesUsed.add("AirLabs");
              else if (data.source?.startsWith("aviationstack")) sourcesUsed.add("AviationStack");
              if (data.livePositionSource === "adsb.lol") sourcesUsed.add("ADSB.lol");
              if (data.warning) warnings.push(`${leg.flightNumber}: ${data.warning}`);
              return { ...data.leg, id: leg.id };
            }
            failures.push(
              `${leg.flightNumber}: ${data.error ?? `HTTP ${res.status}`}`
            );
          } catch {
            failures.push(`${leg.flightNumber}: network error`);
          }
          return leg;
        })
      );

      setJourneys((prev) =>
        prev.map((j) =>
          j.id === currentJourney.id ? { ...j, legs: refreshedLegs } : j
        )
      );
      setNowMs(Date.now());

      if (failures.length > 0) {
        setBanner({
          tone: "error",
          message: `Refresh issues — ${failures.join(" | ")}`,
        });
      } else if (warnings.length > 0) {
        setBanner({
          tone: "warning",
          message: warnings.join(" | "),
        });
      } else {
        const providerLabel =
          sourcesUsed.size > 0 ? Array.from(sourcesUsed).join(" + ") : "live feed";
        setBanner({
          tone: "info",
          message: `Updated ${updatedCount}/${currentJourney.legs.length} flight leg(s) via ${providerLabel}.`,
        });
      }
    } finally {
      setIsRefreshing(false);
    }
  }, [currentJourney]);

  const cycleSheetHeight = () => {
    setSheetHeight((prev) =>
      prev === "collapsed" ? "half" : prev === "half" ? "expanded" : "collapsed"
    );
  };

  const activeBanner = banner ?? (mapWarning ? { tone: "warning" as const, message: mapWarning } : null);
  const flightsConfigured = health
    ? health.aviationStackConfigured || health.airLabsConfigured
    : true;

  return (
    <ErrorBoundary
      title="AeroFlight 3D encountered an error"
      fallbackMessage="An unexpected error occurred. Click Retry to restore the interface."
    >
      <main className="relative h-dvh w-screen overflow-hidden bg-[#040914] text-slate-100 select-none">
        {/* Full-Bleed CesiumJS 3D Globe */}
        <div className="absolute inset-0 z-0">
          <ErrorBoundary
            title="3D Globe Unavailable"
            fallbackMessage="WebGL rendering encountered an error on this device. Your journey tracker and connection risk engine remain available."
          >
            <CesiumGlobe
              legs={computedLegs}
              activeLegId={activeLeg?.id ?? ""}
              activeTelemetry={activeTelemetry}
              cameraMode={cameraMode}
              recenterSignal={recenterSignal}
              showWeatherRadar={showWeatherRadar}
              showHazards={showHazards}
              showAirports={showAirports}
              showLiveRadar={showLiveRadar}
              radarFrame={activeRadarFrame}
              hazards={hazards}
              liveAircraft={liveAircraft}
              onSelectLiveAircraft={setSelectedLiveAircraft}
              onSelectLeg={setActiveLegId}
              onMapWarning={setMapWarning}
            />
          </ErrorBoundary>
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
                Live End-to-End Journey & Connection Tracker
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
            <ToolbarButton
              id="btn-cam-recenter"
              active={false}
              onClick={() => setRecenterSignal((n) => n + 1)}
              icon={<Crosshair className="h-3.5 w-3.5" />}
              label="Recenter"
            />

            <div className="mx-1 h-5 w-px bg-slate-800" />

            <ToolbarButton
              id="btn-layer-weather"
              active={showWeatherRadar}
              onClick={() => {
                setShowWeatherRadar((v) => {
                  if (v) setIsRadarPlaying(false);
                  return !v;
                });
              }}
              icon={<CloudRain className="h-3.5 w-3.5" />}
              label="Radar"
            />
            {showWeatherRadar && radarFrames.length > 1 && (
              <ToolbarButton
                id="btn-radar-loop"
                active={isRadarPlaying}
                onClick={() => setIsRadarPlaying((p) => !p)}
                icon={isRadarPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                label={isRadarPlaying ? "Pause" : "Loop"}
              />
            )}
            <ToolbarButton
              id="btn-layer-sigmets"
              active={showHazards}
              onClick={() => setShowHazards((v) => !v)}
              icon={<ShieldAlert className="h-3.5 w-3.5" />}
              label="SIGMETs"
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
              id="btn-mobile-recenter"
              onClick={() => setRecenterSignal((n) => n + 1)}
              aria-label="Recenter map"
              className="rounded-xl border border-slate-800/85 bg-slate-950/80 p-2 text-slate-300 shadow-lg backdrop-blur-xl transition hover:text-white"
            >
              <Crosshair className="h-4 w-4" />
            </button>

            <button
              type="button"
              id="btn-mobile-weather"
              onClick={() => {
                setShowWeatherRadar((v) => {
                  if (v) setIsRadarPlaying(false);
                  return !v;
                });
              }}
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
              id="btn-mobile-sigmets"
              onClick={() => setShowHazards((v) => !v)}
              aria-label="Toggle NOAA SIGMET hazards"
              className={`rounded-xl border p-2 shadow-lg backdrop-blur-xl transition ${
                showHazards
                  ? "border-rose-400/60 bg-rose-500/25 text-rose-200"
                  : "border-slate-800/85 bg-slate-950/80 text-slate-300"
              }`}
            >
              <ShieldAlert className="h-4 w-4" />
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

        {/* Actionable Status / Error Banners */}
        {(activeBanner || liveStatusNote || (isRadarPlaying && activeRadarFrame)) && (
          <div className="pointer-events-none absolute top-16 left-1/2 z-30 flex w-[min(92vw,520px)] -translate-x-1/2 flex-col items-center gap-1.5 lg:top-20">
            {activeBanner && (
              <div
                role={activeBanner.tone === "error" ? "alert" : "status"}
                className={`pointer-events-auto flex w-full items-start justify-between gap-2 rounded-xl border px-3 py-2 text-[11px] font-medium shadow-xl backdrop-blur-xl ${
                  activeBanner.tone === "error"
                    ? "border-rose-500/40 bg-rose-950/90 text-rose-200"
                    : activeBanner.tone === "warning"
                      ? "border-amber-500/35 bg-amber-950/90 text-amber-200"
                      : "border-sky-500/35 bg-slate-950/90 text-sky-200"
                }`}
              >
                <div className="flex items-start gap-2">
                  {activeBanner.tone !== "info" && (
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  )}
                  <span className="leading-snug">{activeBanner.message}</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (banner) setBanner(null);
                    else setMapWarning(null);
                  }}
                  aria-label="Dismiss notification"
                  className="shrink-0 rounded p-0.5 opacity-75 hover:opacity-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {isRadarPlaying && activeRadarFrame && (
              <div className="rounded-full border border-sky-500/35 bg-slate-950/85 px-3 py-1 font-mono text-[11px] text-sky-200 shadow-lg backdrop-blur-xl tabular-nums">
                Radar {new Date(activeRadarFrame.time * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" })} UTC ({radarFrameIndex + 1}/{radarFrames.length})
              </div>
            )}

            {liveStatusNote && (
              <div className="rounded-full border border-amber-500/35 bg-slate-950/85 px-3 py-1 text-[11px] font-medium text-amber-200 shadow-lg backdrop-blur-xl">
                {liveStatusNote}
              </div>
            )}
          </div>
        )}

        {/* Desktop Left Sidebar: Journey & Connection Tracker */}
        <aside className="pointer-events-auto absolute top-20 bottom-5 left-5 z-20 hidden w-[360px] flex-col overflow-y-auto rounded-2xl border border-slate-800/90 bg-slate-950/82 p-4 shadow-2xl backdrop-blur-xl [scrollbar-width:thin] lg:flex">
          <JourneyPanel
            journeys={journeys}
            selectedJourneyId={selectedJourneyId}
            onSelectJourney={handleSelectJourney}
            onDeleteJourney={handleDeleteJourney}
            onRefreshJourney={handleRefreshJourney}
            isRefreshing={isRefreshing}
            legs={computedLegs}
            connections={connections}
            worstRisk={worstRisk}
            activeLegId={activeLeg?.id ?? ""}
            onSelectLeg={setActiveLegId}
            onOpenAddModal={() => setShowCustomModal(true)}
            flightsConfigured={flightsConfigured}
            disruptions={disruptions}
          />
        </aside>

        {/* Desktop Bottom-Right Telemetry & Weather Dock */}
        {(activeTelemetry || weatherList.length > 0 || weatherError || selectedLiveAircraft) && (
          <section className="pointer-events-auto absolute right-5 bottom-5 z-20 hidden w-[460px] max-w-[calc(100vw-420px)] lg:block">
            <TelemetryDock
              activeLeg={activeLeg}
              telemetry={activeTelemetry}
              weatherList={weatherList}
              weatherError={weatherError}
              selectedLiveAircraft={selectedLiveAircraft}
              onClearLiveAircraft={() => setSelectedLiveAircraft(null)}
              aircraftEnrichment={activeEnrichment}
              enrichmentLoading={activeEnrichmentLoading}
            />
          </section>
        )}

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

          <div className="flex-1 overflow-y-auto px-4 pb-3 select-text">
            {mobileTab === "journey" && (
              <JourneyPanel
                journeys={journeys}
                selectedJourneyId={selectedJourneyId}
                onSelectJourney={handleSelectJourney}
                onDeleteJourney={handleDeleteJourney}
                onRefreshJourney={handleRefreshJourney}
                isRefreshing={isRefreshing}
                legs={computedLegs}
                connections={connections}
                worstRisk={worstRisk}
                activeLegId={activeLeg?.id ?? ""}
                onSelectLeg={setActiveLegId}
                onOpenAddModal={() => setShowCustomModal(true)}
                flightsConfigured={flightsConfigured}
                disruptions={disruptions}
              />
            )}

            {mobileTab === "telemetry" && (
              <TelemetryDock
                activeLeg={activeLeg}
                telemetry={activeTelemetry}
                weatherList={weatherList}
                weatherError={weatherError}
                selectedLiveAircraft={selectedLiveAircraft}
                onClearLiveAircraft={() => setSelectedLiveAircraft(null)}
                aircraftEnrichment={activeEnrichment}
                enrichmentLoading={activeEnrichmentLoading}
                compact
              />
            )}
          </div>

          <nav
            aria-label="Mobile navigation"
            className="grid grid-cols-2 border-t border-slate-800/90 bg-slate-950/95 px-2 py-2"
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
              label="Telemetry & Weather"
            />
          </nav>
        </section>

        {/* Live Multi-Leg Journey Modal */}
        {showCustomModal && (
          <CustomJourneyModal
            onClose={() => setShowCustomModal(false)}
            onCreate={handleCreateJourney}
            aviationStackConfigured={flightsConfigured}
          />
        )}
      </main>
    </ErrorBoundary>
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
