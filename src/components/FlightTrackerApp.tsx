"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Camera,
  ChevronDown,
  ChevronUp,
  CloudRain,
  Crosshair,
  Globe,
  ListChecks,
  Map as MapIcon,
  Pause,
  Plane,
  Play,
  RefreshCw,
  WifiOff,
  X,
} from "lucide-react";
import { resolveAirport } from "@/lib/airports";
import { useTravelRefresh } from "@/hooks/useTravelRefresh";
import { airportDate } from "@/lib/journeySetup";
import { formatClock, getHeaderClocks } from "@/lib/clocks";
import {
  assessConnections,
  computeJourneyLegs,
  getWorstConnectionRisk,
} from "@/lib/connectionRisk";
import { isKnownGate } from "@/lib/cphTransfer";
import { computeLegTelemetry } from "@/lib/flightMath";
import { trackedLegs } from "@/lib/travelRefresh";
import { getJourneyRefreshStatus, isPastFlight } from "@/lib/refreshStatus";
import { buildShareQuery, copyShareLink, mergeSharedJourney, parseShareParams } from "@/lib/shareLink";
import { sanitizeSavedJourneys } from "@/lib/storage";
import type {
  AircraftEnrichment,
  Airport,
  AirportWeather,
  ConnectionRiskLevel,
  CphTransferInfo,
  FlightLeg,
  HealthStatus,
  InboundAircraftStatus,
  Journey,
  RadarFrame,
} from "@/lib/types";
import AircraftDetailsCard from "./AircraftDetailsCard";
import type { CameraMode } from "./CesiumGlobe";
import CustomJourneyModal from "./CustomJourneyModal";
import ErrorBoundary from "./ErrorBoundary";
import JourneyPanel from "./JourneyPanel";
import PwaManager from "./PwaManager";

const CesiumGlobe = dynamic(() => import("./CesiumGlobe"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full items-center justify-center bg-md-surface text-sm text-md-on-surface-variant">
      Loading 3D globe…
    </div>
  ),
});

type ViewMode = "journey" | "globe";

interface StatusBanner {
  tone: "info" | "warning" | "error";
  message: string;
  refreshIssue?: boolean;
}

const STORAGE_KEY = "aeroflight3d.journeys.v1";
const NM_TO_MILES = 1.15078;

const RISK_PILL: Record<ConnectionRiskLevel, string> = {
  safe: "bg-md-ok-container text-md-on-ok-container",
  tight: "bg-md-amber-container text-md-on-amber-container",
  at_risk: "bg-md-error-container text-md-on-error-container",
  missed: "bg-md-error-container text-md-on-error-container",
  cancelled: "bg-md-error-container text-md-on-error-container",
};

export default function FlightTrackerApp() {
  const [journeys, setJourneys] = useState<Journey[]>([]);
  const [selectedJourneyId, setSelectedJourneyId] = useState<string | null>(null);
  const [activeLegId, setActiveLegId] = useState<string>("");
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isOffline, setIsOffline] = useState(false);
  const hasHydratedRef = useRef(false);

  // View & optional Globe controls
  const [viewMode, setViewMode] = useState<ViewMode>("journey");
  const [cameraMode, setCameraMode] = useState<CameraMode>("globe");
  const [recenterSignal, setRecenterSignal] = useState(0);
  const [showWeatherRadar, setShowWeatherRadar] = useState(false);
  const [showAirports, setShowAirports] = useState(true);
  const [showGlobeAircraft, setShowGlobeAircraft] = useState(false);

  // Modal state
  const [showCustomModal, setShowCustomModal] = useState(false);
  const [modalPresetId, setModalPresetId] = useState<string | null>(null);

  // Live API data
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [weatherList, setWeatherList] = useState<AirportWeather[]>([]);
  const [weatherError, setWeatherError] = useState<string | null>(null);
  const [radarFrames, setRadarFrames] = useState<RadarFrame[]>([]);
  const [radarFrameIndex, setRadarFrameIndex] = useState(0);
  const [isRadarPlaying, setIsRadarPlaying] = useState(false);
  const [enrichmentCache, setEnrichmentCache] = useState<
    Record<string, AircraftEnrichment | null>
  >({});
  const [enrichmentLoadingKey, setEnrichmentLoadingKey] = useState<string | null>(
    null
  );
  const [inboundByLegId, setInboundByLegId] = useState<
    Record<string, InboundAircraftStatus | undefined>
  >({});
  const [inboundLoadingLegIds, setInboundLoadingLegIds] = useState<Set<string>>(
    () => new Set()
  );
  const [inboundErrorByLegId, setInboundErrorByLegId] = useState<
    Record<string, string | null | undefined>
  >({});
  const [inboundRefreshSignal, setInboundRefreshSignal] = useState(0);
  const [cphTransfer, setCphTransfer] = useState<CphTransferInfo | null>(null);
  const [cphTransferLoading, setCphTransferLoading] = useState(false);
  const [cphTransferError, setCphTransferError] = useState<string | null>(null);
  const [cphTransferRefreshSignal, setCphTransferRefreshSignal] = useState(0);
  const cphForceRefreshRef = useRef(false);
  const [shareCopied, setShareCopied] = useState(false);
  const shareCopiedTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (shareCopiedTimeoutRef.current) {
        clearTimeout(shareCopiedTimeoutRef.current);
      }
    };
  }, []);
  const [initialLookupFlights, setInitialLookupFlights] = useState<
    [string, string] | undefined
  >(undefined);
  const [initialLookupDate, setInitialLookupDate] = useState<string | undefined>(
    undefined
  );
  const [banner, setBanner] = useState<StatusBanner | null>(null);
  const [mapWarning, setMapWarning] = useState<string | null>(null);
  const [clockNow, setClockNow] = useState<Date | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const lastNowUpdateRef = useRef(0);

  // 1. Load share link (if present) or saved journeys after mount
  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(async () => {
      if (cancelled) return;
      try {
        let saved: Journey[] = [];
        try {
          const raw = window.localStorage.getItem(STORAGE_KEY);
          if (raw) saved = sanitizeSavedJourneys(JSON.parse(raw));
        } catch {
          setBanner({ tone: "warning", message: "Could not read saved trips on this device." });
        }
        const selectTrip = (trips: Journey[]) => {
          if (!trips.length) return;
          setJourneys(trips);
          setSelectedJourneyId(trips[0].id);
          setActiveLegId(trips[0].legs[0].id);
        };
        const shared = parseShareParams(new URLSearchParams(window.location.search));
        if (shared?.kind === "manual") {
          selectTrip(mergeSharedJourney(saved, shared.journey));
          setBanner({
            tone: "info",
            message: `Loaded shared trip: ${shared.journey.subtitle}.`,
          });
          return;
        }

        if (shared?.kind === "lookup") {
          setInitialLookupFlights([
            shared.flights[0] ?? "",
            shared.flights[1] ?? "",
          ]);
          if (shared.date) {
            setInitialLookupDate(shared.date);
          }
          const results = await Promise.all(
            shared.flights.map(async (code, idx) => {
              try {
                const legDate = shared.flightDates?.[idx] ?? shared.date;
                const params = new URLSearchParams({ flight: code });
                if (legDate) params.set("date", legDate);
                const res = await fetch(`/api/flights?${params.toString()}`);
                const data = (await res.json().catch(() => ({}))) as {
                  leg?: FlightLeg;
                  error?: string;
                };
                if (!res.ok || !data.leg) {
                  return {
                    ok: false as const,
                    code,
                    error: data.error ?? `HTTP ${res.status}`,
                  };
                }
                return {
                  ok: true as const,
                  leg: {
                    ...data.leg,
                    id: `${data.leg.flightNumber}-${Date.now()}-${idx}`,
                    flightDate: data.leg.flightDate ?? legDate,
                  },
                };
              } catch {
                return { ok: false as const, code, error: "network error" };
              }
            })
          );
          if (cancelled) return;

          const failures = results.filter((r) => !r.ok);
          if (failures.length === 0) {
            const legs = results
              .filter((r): r is Extract<typeof r, { ok: true }> => r.ok)
              .map((r) => r.leg)
              .sort(
                (a, b) =>
                  new Date(a.scheduledDepartureUtc).getTime() -
                  new Date(b.scheduledDepartureUtc).getTime()
              );
            const routeCodes = [legs[0].originIata, ...legs.map((l) => l.destinationIata)];
            const travelDate = shared.date ?? legs[0]?.flightDate;
            const sharedJourney: Journey = {
              id: `shared-${Date.now()}`,
              travelerName: routeCodes.join(" → "),
              title: routeCodes.join(" → "),
              subtitle: legs.map((l) => l.flightNumber).join(" · "),
              ...(travelDate ? { travelDate } : {}),
              legs,
            };
            selectTrip(mergeSharedJourney(saved, sharedJourney));
            return;
          }

          setBanner({
            tone: "warning",
            message: `Could not load shared flight(s) automatically — ${failures
              .map((f) => `${f.code}: ${f.error}`)
              .join(" | ")}`,
          });
        }

        selectTrip(saved);
      } catch {
        setBanner({
          tone: "warning",
          message: "Could not load this journey. Check the shared link and retry.",
        });
      } finally {
        hasHydratedRef.current = true;
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // 2. Persist journeys after hydration
  useEffect(() => {
    if (!hasHydratedRef.current) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(journeys));
    } catch {
      console.warn("Could not persist journeys in browser storage.");
    }
  }, [journeys]);

  // 3. Check server-side integration health (booleans only)
  useEffect(() => {
    let cancelled = false;
    fetch("/api/health")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: HealthStatus | null) => {
        if (!cancelled && data) setHealth(data);
      })
      .catch(() => {
        // Individual endpoints report explicit errors if unreachable
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // 4. Local clocks for UK, transfer airport & Lithuania + 1-min progress refresh
  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      setClockNow(now);
      if (now.getTime() - lastNowUpdateRef.current >= 60_000) {
        lastNowUpdateRef.current = now.getTime();
        setNowMs(now.getTime());
      }
    };
    updateClock();
    const id = setInterval(updateClock, 15_000);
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
        // Non-fatal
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

  const effectiveNowMs = clockNow ? clockNow.getTime() : nowMs;

  const refreshStatus = useMemo(
    () => getJourneyRefreshStatus(trackedLegs(computedLegs, effectiveNowMs), effectiveNowMs),
    [computedLegs, effectiveNowMs]
  );

  const headerClocks = useMemo(
    () => getHeaderClocks(computedLegs, connections),
    [computedLegs, connections]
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

  // 5. Fetch plain-English weather (including Klaipėda / Palanga PLQ wind)
  useEffect(() => {
    if (journeyAirportIcaos.length === 0) return;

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
            ? "No recent weather reports available for these airports."
            : null
        );
      })
      .catch(() => {
        if (!cancelled) {
          setWeatherList([]);
          setWeatherError("Network error while loading airport weather.");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [journeyAirportIcaos]);

  // 5b. Look up CPH gate walk time & passport control wait time once both gates are known
  const cphAirportIata = worstRisk?.airportChange ? undefined : worstRisk?.airportIata;
  const cphFromGate = worstRisk?.fromGate ?? "";
  const cphToGate = worstRisk?.toGate ?? "";
  const cphSchengenCrossing = worstRisk?.schengenCrossing ?? "none";

  useEffect(() => {
    if (
      cphAirportIata !== "CPH" ||
      !isKnownGate(cphFromGate) ||
      !isKnownGate(cphToGate)
    ) {
      cphForceRefreshRef.current = false;
      Promise.resolve().then(() => {
        setCphTransfer(null);
        setCphTransferError(null);
        setCphTransferLoading(false);
      });
      return;
    }

    const forceRefresh = cphForceRefreshRef.current;
    cphForceRefreshRef.current = false;

    const query = new URLSearchParams({
      fromGate: cphFromGate,
      toGate: cphToGate,
      schengenCrossing: cphSchengenCrossing,
    });
    if (forceRefresh) {
      query.set("refresh", "1");
    }

    let cancelled = false;
    Promise.resolve()
      .then(() => {
        if (!cancelled) {
          setCphTransferLoading(true);
          setCphTransferError(null);
        }
        return fetch(`/api/cph-transfer?${query.toString()}`);
      })
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as Partial<CphTransferInfo> & {
          error?: string;
        };
        if (cancelled) return;
        if (!res.ok) {
          setCphTransferError(
            data.error ?? `CPH transfer lookup failed (HTTP ${res.status}).`
          );
          return;
        }
        setCphTransfer(data as CphTransferInfo);
      })
      .catch(() => {
        if (!cancelled) {
          setCphTransferError("Network error while checking CPH transfer times.");
        }
      })
      .finally(() => {
        if (!cancelled) setCphTransferLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    cphAirportIata,
    cphFromGate,
    cphToGate,
    cphSchengenCrossing,
    cphTransferRefreshSignal,
  ]);

  // 6. Lazy-fetch RainViewer precipitation radar frames only when Globe radar is enabled
  useEffect(() => {
    if (viewMode !== "globe" || !showWeatherRadar || radarFrames.length > 0) {
      return;
    }

    let cancelled = false;
    fetch("/api/radar")
      .then((res) => res.json())
      .then(
        (data: { frame?: RadarFrame | null; frames?: RadarFrame[]; warning?: string }) => {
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
        }
      )
      .catch(() => {
        if (!cancelled) {
          setBanner((prev) =>
            prev ?? {
              tone: "warning",
              message: "Rain radar could not be loaded right now.",
            }
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [viewMode, showWeatherRadar, radarFrames.length]);

  useEffect(() => {
    if (!isRadarPlaying || !showWeatherRadar || viewMode !== "globe" || radarFrames.length < 2) {
      return;
    }
    const id = setInterval(() => {
      setRadarFrameIndex((prev) => (prev + 1) % radarFrames.length);
    }, 1500);
    return () => clearInterval(id);
  }, [isRadarPlaying, showWeatherRadar, viewMode, radarFrames.length]);

  const activeRadarFrame =
    radarFrames[radarFrameIndex] ?? radarFrames[radarFrames.length - 1] ?? null;

  // 7. Fetch aircraft photo & airframe details for the active leg
  const getLegEnrichmentKey = useCallback((leg: FlightLeg): string | null => {
    const hex = leg.icao24?.trim().toUpperCase() || leg.livePosition?.icao24 || undefined;
    const reg =
      leg.registration && leg.registration !== "N/A"
        ? leg.registration.trim().toUpperCase()
        : undefined;
    const callsign = leg.callsign?.trim().toUpperCase() || undefined;
    if (!hex && !reg && !callsign) return null;
    return `leg:${hex ?? ""}|${reg ?? ""}|${callsign ?? ""}`;
  }, []);

  const activeEnrichmentKey = activeLeg ? getLegEnrichmentKey(activeLeg) : null;

  useEffect(() => {
    if (!activeLeg || !activeEnrichmentKey) return;
    if (activeEnrichmentKey in enrichmentCache) return;

    const hex =
      activeLeg.icao24?.trim().toUpperCase() || activeLeg.livePosition?.icao24 || undefined;
    const reg =
      activeLeg.registration && activeLeg.registration !== "N/A"
        ? activeLeg.registration.trim().toUpperCase()
        : undefined;
    const callsign = activeLeg.callsign?.trim().toUpperCase() || undefined;

    const query = new URLSearchParams();
    if (hex) query.set("hex", hex);
    if (reg) query.set("reg", reg);
    if (callsign) query.set("callsign", callsign);
    if (!query.toString()) return;

    let cancelled = false;
    Promise.resolve()
      .then(() => {
        if (!cancelled) setEnrichmentLoadingKey(activeEnrichmentKey);
        return fetch(`/api/aircraft?${query.toString()}`);
      })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { enrichment?: AircraftEnrichment | null } | null) => {
        if (cancelled) return;
        setEnrichmentCache((prev) => ({
          ...prev,
          [activeEnrichmentKey]: data?.enrichment ?? null,
        }));
      })
      .catch(() => {
        if (!cancelled) {
          setEnrichmentCache((prev) => ({ ...prev, [activeEnrichmentKey]: null }));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setEnrichmentLoadingKey((prev) =>
            prev === activeEnrichmentKey ? null : prev
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeLeg, activeEnrichmentKey, enrichmentCache]);

  const enrichmentByLegId = useMemo(() => {
    const map: Record<string, AircraftEnrichment | null> = {};
    for (const leg of computedLegs) {
      const key = getLegEnrichmentKey(leg);
      map[leg.id] = key ? (enrichmentCache[key] ?? null) : null;
    }
    return map;
  }, [computedLegs, getLegEnrichmentKey, enrichmentCache]);

  const enrichmentLoadingLegId =
    activeLeg && activeEnrichmentKey && enrichmentLoadingKey === activeEnrichmentKey
      ? activeLeg.id
      : null;

  const activeEnrichment = activeLeg ? (enrichmentByLegId[activeLeg.id] ?? null) : null;

  // 8. Check whether the physical aircraft for each pre-departure leg has arrived
  const inboundLegTargets = useMemo(
    () =>
      computedLegs
        .filter(
          (leg) =>
            leg.status === "scheduled" ||
            leg.status === "boarding" ||
            leg.status === "delayed"
        )
        .map((leg) => {
          const apiReg =
            leg.registration && leg.registration !== "N/A"
              ? leg.registration.trim().toUpperCase()
              : "";
          const manualReg = leg.manualRegistration?.trim().toUpperCase() || "";
          const effectiveReg = manualReg || apiReg;
          // Do not fall back to the API's hex if the user overrode the tail number
          const useApiHex = !manualReg || manualReg === apiReg;

          return {
            id: leg.id,
            nearDeparture: effectiveNowMs >= Date.parse(leg.scheduledDepartureUtc) - 2 * 3600_000 &&
              effectiveNowMs <= Date.parse(leg.estimatedDepartureUtc) + 2 * 3600_000,
            originIata: leg.originIata,
            reg: effectiveReg,
            hex: useApiHex ? leg.icao24 || leg.livePosition?.icao24 || "" : "",
            callsign: leg.callsign || "",
          };
        }),
    [computedLegs, effectiveNowMs]
  );

  const inboundTargetsKey = useMemo(
    () =>
      inboundLegTargets
        .filter((t) => t.nearDeparture)
        .map((t) => `${t.id}:${t.originIata}:${t.reg}:${t.hex}:${t.callsign}`)
        .join("|"),
    [inboundLegTargets]
  );

  const fetchInboundTarget = useCallback(
    async (target: {
      id: string;
      originIata: string;
      reg: string;
      hex: string;
      callsign: string;
    }, automatic = false): Promise<{ id: string; status?: InboundAircraftStatus; error?: string }> => {
      const query = new URLSearchParams({ origin: target.originIata });
      if (automatic) query.set("automatic", "1");
      if (target.reg) query.set("reg", target.reg);
      if (target.hex) query.set("hex", target.hex);
      if (target.callsign) query.set("callsign", target.callsign);

      try {
        const res = await fetch(`/api/inbound?${query.toString()}`);
        const data = (await res.json().catch(() => ({}))) as {
          inbound?: InboundAircraftStatus;
          error?: string;
        };
        if (!res.ok || !data.inbound) {
          return {
            id: target.id,
            error: data.error ?? `Unable to check plane location (HTTP ${res.status}).`,
          };
        }
        return { id: target.id, status: data.inbound };
      } catch {
        return {
          id: target.id,
          error: "Network error while checking aircraft location.",
        };
      }
    },
    []
  );

  useEffect(() => {
    const targets = inboundLegTargets.filter((target) => target.nearDeparture);
    if (!targets.length || isOffline || document.visibilityState !== "visible") return;

    let cancelled = false;
    Promise.resolve().then(async () => {
      if (cancelled) return;
      setInboundLoadingLegIds(new Set(targets.map((t) => t.id)));

      const updates = await Promise.all(targets.map((target) => fetchInboundTarget(target, true)));

      if (cancelled) return;
      setInboundByLegId((prev) => {
        const next = { ...prev };
        for (const item of updates) {
          if (item.status) next[item.id] = item.status;
        }
        return next;
      });
      setInboundErrorByLegId((prev) => {
        const next = { ...prev };
        for (const item of updates) {
          next[item.id] = item.error ?? null;
        }
        return next;
      });
      setInboundLoadingLegIds(new Set());
    });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inboundTargetsKey, inboundRefreshSignal, fetchInboundTarget, isOffline]);

  const handleCheckInboundLeg = useCallback(
    async (legId: string) => {
      const target = inboundLegTargets.find((t) => t.id === legId);
      if (!target) return;

      setInboundLoadingLegIds((prev) => {
        const next = new Set(prev);
        next.add(legId);
        return next;
      });
      setInboundErrorByLegId((prev) => ({ ...prev, [legId]: null }));

      const result = await fetchInboundTarget(target);

      if (result.status) {
        setInboundByLegId((prev) => ({ ...prev, [legId]: result.status }));
      }
      setInboundErrorByLegId((prev) => ({ ...prev, [legId]: result.error ?? null }));
      setInboundLoadingLegIds((prev) => {
        const next = new Set(prev);
        next.delete(legId);
        return next;
      });
    },
    [inboundLegTargets, fetchInboundTarget]
  );

  const handleSaveManualTail = useCallback(
    (legId: string, registration: string | null) => {
      setInboundErrorByLegId((prev) => ({ ...prev, [legId]: null }));
      setInboundByLegId((prev) => {
        if (!(legId in prev)) return prev;
        const next = { ...prev };
        delete next[legId];
        return next;
      });
      setJourneys((prev) =>
        prev.map((j) => ({
          ...j,
          legs: j.legs.map((leg) =>
            leg.id !== legId
              ? leg
              : {
                  ...leg,
                  manualRegistration: registration ?? undefined,
                }
          ),
        }))
      );
    },
    []
  );

  const handleShareJourney = useCallback(async () => {
    if (!currentJourney) return;
    const shareUrl = `${window.location.origin}${window.location.pathname}${buildShareQuery(
      currentJourney
    )}`;

    const copied = await copyShareLink(shareUrl);
    if (copied) {
      setShareCopied(true);
      setBanner({
        tone: "info",
        message: "Share link copied — send it to anyone to view these flights.",
      });
      if (shareCopiedTimeoutRef.current) {
        clearTimeout(shareCopiedTimeoutRef.current);
      }
      shareCopiedTimeoutRef.current = setTimeout(() => {
        setShareCopied(false);
        shareCopiedTimeoutRef.current = null;
      }, 2500);
    } else {
      setBanner({
        tone: "warning",
        message: `Copy this share link: ${shareUrl}`,
      });
    }
  }, [currentJourney]);

  const handleSelectJourney = useCallback(
    (journeyId: string) => {
      setSelectedJourneyId(journeyId);
      const found = journeys.find((j) => j.id === journeyId);
      setActiveLegId(found?.legs[0]?.id ?? "");
      setWeatherList([]);
      setWeatherError(null);
      setInboundByLegId({});
      setInboundErrorByLegId({});
      setCphTransfer(null);
      setCphTransferError(null);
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
    setInboundByLegId({});
    setInboundErrorByLegId({});
    setCphTransfer(null);
    setCphTransferError(null);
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
        setInboundByLegId({});
        setInboundErrorByLegId({});
        setCphTransfer(null);
        setCphTransferError(null);
      }
      return remaining;
    });
  }, []);

  const handleRefreshCphTransfer = useCallback(() => {
    cphForceRefreshRef.current = true;
    setCphTransferRefreshSignal((n) => n + 1);
  }, []);

  const handleOpenAddModal = useCallback((presetId?: string | null) => {
    setModalPresetId(presetId ?? null);
    setShowCustomModal(true);
  }, []);

  const handleRefreshJourney = useCallback(async (autoIds?: Set<string>) => {
    if (!currentJourney) return;
    const now = Date.now();
    const eligible = computeJourneyLegs(currentJourney.legs, now).filter(
      (leg) => !isPastFlight(leg, now) && (!autoIds || autoIds.has(leg.id))
    );
    if (!eligible.length) return;
    const eligibleIds = new Set(eligible.map((leg) => leg.id));
    const unavailable: string[] = [];
    setIsRefreshing(true);
    if (!autoIds) setBanner(null);

    const failures: string[] = [];
    const warnings: string[] = [];
    const sourcesUsed = new Set<string>();
    let updatedCount = 0;

    try {
      const refreshedLegs: FlightLeg[] = await Promise.all(
        currentJourney.legs.map(async (leg) => {
          if (!eligibleIds.has(leg.id)) return leg;
          try {
            const targetDate = leg.flightDate ?? airportDate(leg.scheduledDepartureUtc,
              leg.originTimezone ?? resolveAirport(leg.originIata, leg)?.timezone) ?? currentJourney.travelDate;
            if (!targetDate) {
              failures.push(leg.flightNumber + ": missing local flight date");
              return leg;
            }
            const params = new URLSearchParams({
              flight: leg.flightNumber,
              refresh: autoIds ? "auto" : "1",
            });
            if (targetDate) params.set("date", targetDate);
            const res = await fetch(`/api/flights?${params.toString()}`);
            const data = (await res.json().catch(() => ({}))) as {
              leg?: FlightLeg;
              source?: string;
              livePositionSource?: string;
              error?: string;
              warning?: string;
            };
            if (res.headers.get("X-Offline-Cache")) {
              failures.push(leg.flightNumber + ": offline, keeping saved schedule");
              return leg;
            }
            if (res.ok && data.leg) {
              if (data.source?.endsWith("-stale") || (
                leg.lastUpdatedUtc && data.leg.lastUpdatedUtc &&
                Date.parse(data.leg.lastUpdatedUtc) < Date.parse(leg.lastUpdatedUtc)
              )) {
                warnings.push(`${leg.flightNumber} has no newer update. Keeping saved details.`);
                return leg;
              }
              if (leg.pendingLiveLookup && (
                data.leg.destinationIata !== leg.destinationIata ||
                data.leg.flightNumber !== leg.flightNumber
              )) {
                warnings.push(`${leg.flightNumber} did not match your ticket. Keeping manual times.`);
                return leg;
              }
              if (data.leg.flightDate !== targetDate || data.leg.originIata !== leg.originIata) {
                failures.push(leg.flightNumber + ": date or origin mismatch");
                return leg;
              }
              updatedCount += 1;
              if (data.source?.startsWith("airlabs")) sourcesUsed.add("AirLabs");
              else if (data.source?.startsWith("aerodatabox")) sourcesUsed.add("AeroDataBox");
              else if (data.source?.startsWith("aviationstack")) {
                sourcesUsed.add("AviationStack");
              }
              if (data.livePositionSource === "adsb.lol") sourcesUsed.add("ADSB.lol");
              if (!autoIds && data.warning) warnings.push(`${leg.flightNumber}: ${data.warning}`);
              return {
                ...data.leg,
                id: leg.id,
                flightDate: data.leg.flightDate ?? targetDate,
                manualRegistration: leg.manualRegistration,
              };
            }
            if (res.status === 404) {
              unavailable.push(leg.flightNumber);
              return leg;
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
          j.id === currentJourney.id ? {
            ...j,
            legs: refreshedLegs.map((leg, i) => ({
              ...leg, manualRegistration: j.legs[i].manualRegistration,
            })),
          } : j
        )
      );
      setNowMs(Date.now());
      setInboundRefreshSignal((n) => n + 1);
      cphForceRefreshRef.current = true;
      setCphTransferRefreshSignal((n) => n + 1);

      if (unavailable.length) {
        const message = `No live match for ${unavailable.join(", ")} on the saved dates. Keeping saved flight details.`;
        if (failures.length) failures.push(message);
        else warnings.push(message);
      }
      if (failures.length > 0) {
        setBanner({
          tone: "error",
          refreshIssue: true,
          message: `Refresh issues — ${failures.join(" | ")}`,
        });
      } else if (warnings.length > 0) {
        setBanner({
          tone: "warning",
          refreshIssue: true,
          message: warnings.join(" | "),
        });
      } else if (autoIds) {
        setBanner((prev) => prev?.refreshIssue ? null : prev);
      } else {
        const providerLabel =
          sourcesUsed.size > 0 ? Array.from(sourcesUsed).join(" + ") : "live feed";
        setBanner({
          tone: "info",
          message: `Updated ${updatedCount}/${eligible.length} flight(s) via ${providerLabel}.`,
        });
      }
    } finally {
      setIsRefreshing(false);
    }
  }, [currentJourney]);

  useTravelRefresh(computedLegs, isRefreshing || isOffline, handleRefreshJourney);

  const activeBanner =
    banner ??
    (viewMode === "globe" && mapWarning
      ? { tone: "warning" as const, message: mapWarning }
      : null);

  const flightsConfigured = health
    ? health.aviationStackConfigured || health.airLabsConfigured || health.aeroDataBoxConfigured
    : true;

  const isGlobeView = viewMode === "globe";

  return (
    <ErrorBoundary
      title="Flight Tracker encountered an error"
      fallbackMessage="An unexpected error occurred. Tap Retry to restore the tracker."
    >
      <PwaManager onOnlineChange={setIsOffline} />
      <div
        className={
          isGlobeView
            ? "relative h-dvh w-screen overflow-hidden bg-md-surface text-md-on-surface"
            : "min-h-dvh bg-md-surface text-md-on-surface"
        }
      >
        {isGlobeView && (
          <header className="pointer-events-none fixed inset-x-0 top-0 z-30 flex items-center justify-between gap-2 p-3 sm:px-5">
            <div className="flex w-full items-center justify-between gap-2">
              {/* Brand */}
              <div className="flex items-center gap-2.5 pointer-events-auto rounded-full bg-md-surface-container/95 px-3.5 py-2 shadow-lg backdrop-blur-md">
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-md-primary-container text-md-on-primary-container">
                  <Plane className="h-4 w-4" />
                </div>
                <div>
                  <h1 className="text-sm font-medium tracking-wide text-md-on-surface">
                    Flight Tracker
                  </h1>
                </div>
              </div>

              {/* M3 Segmented View Switch */}
              <div
                role="tablist"
                aria-label="View mode"
                className="pointer-events-auto flex items-center rounded-full border border-md-outline-variant bg-md-surface-container p-1 shadow-sm"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={!isGlobeView}
                  onClick={() => setViewMode("journey")}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium transition text-md-on-surface-variant hover:text-md-on-surface"
                >
                  <ListChecks className="h-3.5 w-3.5" />
                  <span>Journey</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={isGlobeView}
                  onClick={() => setViewMode("globe")}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium transition bg-md-secondary-container text-md-on-secondary-container"
                >
                  <Globe className="h-3.5 w-3.5" />
                  <span>3D Globe</span>
                </button>
              </div>

              {/* UK, Transfer Airport & Lithuania Local Clocks */}
              <div className="hidden shrink-0 items-center gap-2 text-xs font-medium text-md-on-surface-variant tabular-nums sm:flex pointer-events-auto rounded-full bg-md-surface-container/95 px-3.5 py-2 shadow-lg backdrop-blur-md">
                {headerClocks.map((clock, idx) => (
                  <span
                    key={clock.label}
                    className="inline-flex items-center gap-2 whitespace-nowrap"
                  >
                    {idx > 0 && <span className="opacity-30">|</span>}
                    <span title={clock.title}>
                      <span className="opacity-65">{clock.label}</span>{" "}
                      {clockNow ? formatClock(clockNow, clock.timeZone) : "--:--"}
                    </span>
                  </span>
                ))}
              </div>
            </div>
          </header>
        )}

        {/* Primary View: Journey */}
        {!isGlobeView && (
          <main>
            {isOffline && (
              <div
                role="status"
                className="mb-3 flex items-center gap-2 rounded-2xl bg-md-amber-container px-4 py-2.5 text-xs font-medium text-md-on-amber-container"
              >
                <WifiOff className="h-4 w-4 shrink-0" />
                <span>Offline — showing last saved trip and cached updates on this device.</span>
              </div>
            )}

            {activeBanner && (
              <div
                role={activeBanner.tone === "error" ? "alert" : "status"}
                className={`mb-4 flex items-start justify-between gap-2 rounded-2xl px-4 py-3 text-xs font-medium ${
                  activeBanner.tone === "error"
                    ? "bg-md-error-container text-md-on-error-container"
                    : activeBanner.tone === "warning"
                      ? "bg-md-amber-container text-md-on-amber-container"
                      : "bg-md-primary-container text-md-on-primary-container"
                }`}
              >
                <div className="flex items-start gap-2">
                  {activeBanner.tone !== "info" && (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  )}
                  <span className="leading-snug">{activeBanner.message}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setBanner(null)}
                  aria-label="Dismiss notification"
                  className="shrink-0 rounded-full p-0.5 opacity-80 hover:opacity-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            <JourneyPanel
              journeys={journeys}
              selectedJourneyId={selectedJourneyId}
              onSelectJourney={handleSelectJourney}
              onCreateJourney={handleCreateJourney}
              onDeleteJourney={handleDeleteJourney}
              onShareJourney={handleShareJourney}
              shareCopied={shareCopied}
              onRefreshJourney={() => void handleRefreshJourney()}
              isRefreshing={isRefreshing}
              nowMs={effectiveNowMs}
              isOffline={isOffline}
              legs={computedLegs}
              worstRisk={worstRisk}
              activeLegId={activeLeg?.id ?? ""}
              onSelectLeg={setActiveLegId}
              onOpenAddModal={handleOpenAddModal}
              onOpenGlobe={() => setViewMode("globe")}
              flightsConfigured={flightsConfigured}
              initialLookupFlights={initialLookupFlights}
              initialLookupDate={initialLookupDate}
              weatherList={weatherList}
              weatherError={weatherError}
              inboundByLegId={inboundByLegId}
              inboundLoadingLegIds={inboundLoadingLegIds}
              inboundErrorByLegId={inboundErrorByLegId}
              onCheckInbound={handleCheckInboundLeg}
              onSaveManualTail={handleSaveManualTail}
              enrichmentByLegId={enrichmentByLegId}
              enrichmentLoadingLegId={enrichmentLoadingLegId}
              cphTransfer={cphTransfer}
              cphTransferLoading={cphTransferLoading}
              cphTransferError={cphTransferError}
              onRefreshCphTransfer={handleRefreshCphTransfer}
            />
          </main>
        )}

        {/* Optional View: Lazy-Loaded 3D Globe */}
        {isGlobeView && (
          <main className="relative h-full w-full">
            <div className="absolute inset-0 z-0">
              <ErrorBoundary
                title="3D Globe Unavailable"
                fallbackMessage="WebGL rendering could not start on this device. Switch back to Journey view anytime."
              >
                <CesiumGlobe
                  legs={computedLegs}
                  activeLegId={activeLeg?.id ?? ""}
                  activeTelemetry={activeTelemetry}
                  cameraMode={cameraMode}
                  recenterSignal={recenterSignal}
                  showWeatherRadar={showWeatherRadar}
                  showAirports={showAirports}
                  radarFrame={activeRadarFrame}
                  onSelectLeg={setActiveLegId}
                  onMapWarning={setMapWarning}
                />
              </ErrorBoundary>
            </div>

            {/* M3 Floating Layer Pill Bar */}
            <div className="pointer-events-auto fixed top-16 right-3 z-20 flex flex-wrap items-center justify-end gap-1.5 sm:top-20 sm:right-5">
              <div className="flex items-center gap-1 rounded-full bg-md-surface-container/95 p-1 shadow-lg backdrop-blur-md">
                <GlobeToolbarButton
                  active={cameraMode === "globe"}
                  onClick={() => setCameraMode("globe")}
                  icon={<Globe className="h-3.5 w-3.5" />}
                  label="3D"
                />
                <GlobeToolbarButton
                  active={cameraMode === "2d"}
                  onClick={() => setCameraMode("2d")}
                  icon={<MapIcon className="h-3.5 w-3.5" />}
                  label="2D"
                />
                <GlobeToolbarButton
                  active={false}
                  onClick={() => setRecenterSignal((n) => n + 1)}
                  icon={<Crosshair className="h-3.5 w-3.5" />}
                  label="Recenter"
                />
                <GlobeToolbarButton
                  active={showWeatherRadar}
                  onClick={() =>
                    setShowWeatherRadar((v) => {
                      if (v) setIsRadarPlaying(false);
                      return !v;
                    })
                  }
                  icon={<CloudRain className="h-3.5 w-3.5" />}
                  label="Rain"
                />
                {showWeatherRadar && radarFrames.length > 1 && (
                  <GlobeToolbarButton
                    active={isRadarPlaying}
                    onClick={() => setIsRadarPlaying((p) => !p)}
                    icon={
                      isRadarPlaying ? (
                        <Pause className="h-3.5 w-3.5" />
                      ) : (
                        <Play className="h-3.5 w-3.5" />
                      )
                    }
                    label={isRadarPlaying ? "Pause" : "Loop"}
                  />
                )}
                <GlobeToolbarButton
                  active={showAirports}
                  onClick={() => setShowAirports((v) => !v)}
                  icon={<Plane className="h-3.5 w-3.5" />}
                  label="Airports"
                />
              </div>
            </div>

            {(activeBanner || (isRadarPlaying && activeRadarFrame)) && (
              <div className="pointer-events-none fixed top-28 left-1/2 z-20 flex w-[min(92vw,460px)] -translate-x-1/2 flex-col items-center gap-1.5 sm:top-20">
                {activeBanner && (
                  <div
                    role={activeBanner.tone === "error" ? "alert" : "status"}
                    className={`pointer-events-auto flex w-full items-start justify-between gap-2 rounded-2xl px-3.5 py-2.5 text-xs font-medium shadow-xl ${
                      activeBanner.tone === "error"
                        ? "bg-md-error-container text-md-on-error-container"
                        : activeBanner.tone === "warning"
                          ? "bg-md-amber-container text-md-on-amber-container"
                          : "bg-md-primary-container text-md-on-primary-container"
                    }`}
                  >
                    <span>{activeBanner.message}</span>
                    <button
                      type="button"
                      onClick={() => {
                        if (banner) setBanner(null);
                        else setMapWarning(null);
                      }}
                      aria-label="Dismiss notification"
                      className="shrink-0 opacity-80 hover:opacity-100"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                {isRadarPlaying && activeRadarFrame && (
                  <div className="rounded-full bg-md-surface-container/95 px-3.5 py-1 font-mono text-[11px] text-md-primary shadow-lg tabular-nums">
                    Rain radar{" "}
                    {new Date(activeRadarFrame.time * 1000).toLocaleTimeString(
                      "en-GB",
                      { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" }
                    )}{" "}
                    UK ({radarFrameIndex + 1}/{radarFrames.length})
                  </div>
                )}
              </div>
            )}

            {/* Slim Floating M3 Summary Card */}
            {currentJourney && (
              <div className="pointer-events-auto fixed inset-x-3 bottom-4 z-20 mx-auto max-w-md rounded-[24px] bg-md-surface-container/95 p-4 shadow-2xl backdrop-blur-md sm:inset-x-auto sm:left-5 sm:mx-0 sm:w-[360px]">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-md-on-surface">
                      {currentJourney.title}
                    </p>
                    {activeLeg && activeTelemetry && (
                      <p className="text-xs text-md-on-surface-variant tabular-nums">
                        {activeLeg.flightNumber} ·{" "}
                        <span
                          className={
                            activeTelemetry.isLivePosition ? "font-medium text-md-ok" : ""
                          }
                        >
                          {activeTelemetry.isLivePosition
                            ? activeLeg.livePosition?.source === "adsb.lol"
                              ? "Live ADSB.lol"
                              : activeLeg.livePosition?.source === "airlabs"
                                ? "Live AirLabs"
                                : "Live GPS"
                            : "Schedule est."}
                        </span>{" "}
                        · {Math.round(activeTelemetry.remainingNm * NM_TO_MILES)} mi left
                      </p>
                    )}
                    <p
                      className={`mt-0.5 text-[11px] font-medium tabular-nums ${
                        refreshStatus.isStale
                          ? "text-md-error"
                          : "text-md-on-surface-variant"
                      }`}
                    >
                      {refreshStatus.label}
                      {isOffline ? " · Offline" : ""}
                    </p>
                  </div>

                  {!refreshStatus.isPast && <button
                    type="button"
                    onClick={() => void handleRefreshJourney()}
                    disabled={isRefreshing}
                    aria-label={
                      refreshStatus.isStale
                        ? "Refresh flights — last update is over 20 minutes old"
                        : "Refresh flights"
                    }
                    className={`inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition disabled:opacity-60 ${
                      refreshStatus.isStale
                        ? "bg-[#d93025] text-white shadow-sm hover:bg-[#c5221f]"
                        : "bg-md-primary text-md-on-primary hover:brightness-105"
                    }`}
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${isRefreshing ? "animate-spin" : ""}`}
                    />
                    <span>{isRefreshing ? "Refreshing…" : "Refresh"}</span>
                  </button>}
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  {computedLegs.map((leg) => (
                    <button
                      key={leg.id}
                      type="button"
                      onClick={() => setActiveLegId(leg.id)}
                      className={`rounded-full px-3 py-1 text-[11px] font-medium transition ${
                        leg.id === activeLeg?.id
                          ? "bg-md-primary-container text-md-on-primary-container"
                          : "bg-md-surface-container-high text-md-on-surface-variant hover:text-md-on-surface"
                      }`}
                    >
                      {leg.flightNumber}
                    </button>
                  ))}

                  {worstRisk && (
                    <span
                      className={`ml-auto rounded-full px-3 py-1 text-xs font-bold tabular-nums ${
                        RISK_PILL[worstRisk.riskLevel]
                      }`}
                    >
                      {worstRisk.headline}
                    </span>
                  )}
                </div>

                {activeLeg && (
                  <div className="mt-3 border-t border-md-outline-variant/40 pt-2.5">
                    <button
                      type="button"
                      onClick={() => setShowGlobeAircraft((v) => !v)}
                      className="flex w-full items-center justify-between text-xs font-medium text-md-primary"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Camera className="h-3.5 w-3.5" />
                        Aircraft & photo
                      </span>
                      {showGlobeAircraft ? (
                        <ChevronDown className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronUp className="h-3.5 w-3.5" />
                      )}
                    </button>

                    {showGlobeAircraft && (
                      <div className="mt-2">
                        <AircraftDetailsCard
                          enrichment={activeEnrichment}
                          loading={enrichmentLoadingLegId === activeLeg.id}
                          aircraftFallback={activeLeg.aircraft}
                          registrationFallback={activeLeg.registration}
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </main>
        )}

        {/* Add Trip Modal */}
        {showCustomModal && (
          <CustomJourneyModal
            onClose={() => setShowCustomModal(false)}
            onCreate={handleCreateJourney}
            flightsConfigured={flightsConfigured}
            initialPresetId={modalPresetId}
          />
        )}
      </div>
    </ErrorBoundary>
  );
}

function GlobeToolbarButton({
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
      className={`inline-flex min-h-9 items-center gap-1 rounded-full px-3 text-xs font-medium transition ${
        active
          ? "bg-md-secondary-container text-md-on-secondary-container"
          : "text-md-on-surface-variant hover:text-md-on-surface"
      }`}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}
