"use client";

import { useEffect, useRef, useState } from "react";
import { resolveAirport } from "@/lib/airports";
import { buildFlightRoutePoints } from "@/lib/flightMath";
import type {
  Airport,
  AirspaceHazard,
  ComputedLeg,
  FlightTelemetry,
  LiveAircraft,
  RadarFrame,
} from "@/lib/types";

export type CameraMode = "globe" | "chase" | "2d";

interface CesiumGlobeProps {
  legs: ComputedLeg[];
  activeLegId: string;
  activeTelemetry: FlightTelemetry | null;
  cameraMode: CameraMode;
  recenterSignal: number;
  showWeatherRadar: boolean;
  showHazards?: boolean;
  showAirports: boolean;
  showLiveRadar: boolean;
  radarFrame: RadarFrame | null;
  hazards?: AirspaceHazard[];
  liveAircraft: LiveAircraft[];
  onSelectLiveAircraft: (aircraft: LiveAircraft | null) => void;
  onSelectLeg: (legId: string) => void;
  onMapWarning?: (warning: string | null) => void;
}

const FEET_TO_METERS = 0.3048;

function createPlaneSvgDataUrl(color = "#38bdf8", glow = "#0ea5e9"): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
    <defs>
      <filter id="g" x="-40%" y="-40%" width="180%" height="180%">
        <feGaussianBlur stdDeviation="2.5" result="b"/>
        <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
      </filter>
    </defs>
    <path filter="url(#g)" fill="${color}" stroke="${glow}" stroke-width="1"
      d="M32 6 L36 24 L56 34 L56 39 L36 33 L35 48 L43 53 L43 57 L32 54 L21 57 L21 53 L29 48 L28 33 L8 39 L8 34 L28 24 Z"/>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

const ACTIVE_PLANE_ICON = createPlaneSvgDataUrl("#e0f2fe", "#38bdf8");
const RADAR_PLANE_ICON = createPlaneSvgDataUrl("#fbbf24", "#f59e0b");

function hazardColorHex(hazard: string): string {
  const h = hazard.toUpperCase();
  if (h.includes("CONV") || h.includes("TS") || h.includes("THUNDER")) return "#f43f5e";
  if (h.includes("TURB")) return "#f59e0b";
  if (h.includes("ICE") || h.includes("ICING")) return "#06b6d4";
  if (h.includes("VA") || h.includes("VOLC") || h.includes("ASH")) return "#a855f7";
  if (h.includes("TC") || h.includes("CYCLONE")) return "#f97316";
  return "#eab308";
}

type CesiumModule = typeof import("cesium");

export default function CesiumGlobe({
  legs,
  activeLegId,
  activeTelemetry,
  cameraMode,
  recenterSignal,
  showWeatherRadar,
  showHazards = false,
  showAirports,
  showLiveRadar,
  radarFrame,
  hazards = [],
  liveAircraft,
  onSelectLiveAircraft,
  onSelectLeg,
  onMapWarning,
}: CesiumGlobeProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<import("cesium").Viewer | null>(null);
  const cesiumRef = useRef<CesiumModule | null>(null);
  const radarLayerRef = useRef<import("cesium").ImageryLayer | null>(null);
  const journeyEntitiesRef = useRef<import("cesium").Entity[]>([]);
  const planeEntityRef = useRef<import("cesium").Entity | null>(null);
  const liveAircraftEntitiesRef = useRef<import("cesium").Entity[]>([]);
  const hazardEntitiesRef = useRef<import("cesium").Entity[]>([]);
  const lastCameraKeyRef = useRef<string>("");

  const [viewerReady, setViewerReady] = useState(false);
  const [webglError, setWebglError] = useState<string | null>(null);

  const onSelectLiveAircraftRef = useRef(onSelectLiveAircraft);
  const onSelectLegRef = useRef(onSelectLeg);
  const onMapWarningRef = useRef(onMapWarning);
  useEffect(() => {
    onSelectLiveAircraftRef.current = onSelectLiveAircraft;
    onSelectLegRef.current = onSelectLeg;
    onMapWarningRef.current = onMapWarning;
  }, [onSelectLiveAircraft, onSelectLeg, onMapWarning]);

  // 1. Initialize Cesium Viewer once with proper cleanup and Ion fallback
  useEffect(() => {
    let disposed = false;
    let handler: import("cesium").ScreenSpaceEventHandler | null = null;

    async function initViewer() {
      if (!containerRef.current) return;

      try {
        (window as unknown as { CESIUM_BASE_URL?: string }).CESIUM_BASE_URL =
          "/cesium";
        const Cesium = await import("cesium");
        if (disposed || !containerRef.current) return;

        cesiumRef.current = Cesium;

        const ionToken = process.env.NEXT_PUBLIC_CESIUM_ION_TOKEN?.trim();
        let usingIonImagery = false;
        let imageryProvider: import("cesium").ImageryProvider;

        if (ionToken) {
          Cesium.Ion.defaultAccessToken = ionToken;
          try {
            imageryProvider = await Cesium.createWorldImageryAsync({
              style: Cesium.IonWorldImageryStyle.AERIAL_WITH_LABELS,
            });
            usingIonImagery = true;
          } catch {
            if (disposed || !containerRef.current) return;
            imageryProvider = new Cesium.OpenStreetMapImageryProvider({
              url: "https://tile.openstreetmap.org/",
            });
            onMapWarningRef.current?.(
              "Cesium Ion imagery failed (check token or domain restriction); using OpenStreetMap tiles."
            );
          }
        } else {
          imageryProvider = new Cesium.OpenStreetMapImageryProvider({
            url: "https://tile.openstreetmap.org/",
          });
        }

        if (disposed || !containerRef.current) return;

        let terrainProvider: import("cesium").TerrainProvider | undefined;
        if (ionToken && usingIonImagery) {
          try {
            terrainProvider = await Cesium.createWorldTerrainAsync();
          } catch {
            onMapWarningRef.current?.(
              "Cesium World Terrain unavailable; displaying standard ellipsoid globe."
            );
          }
        }

        if (disposed || !containerRef.current) return;

        const viewer = new Cesium.Viewer(containerRef.current, {
          baseLayer: new Cesium.ImageryLayer(imageryProvider),
          terrainProvider,
          animation: false,
          timeline: false,
          baseLayerPicker: false,
          geocoder: false,
          homeButton: false,
          sceneModePicker: false,
          navigationHelpButton: false,
          fullscreenButton: false,
          infoBox: false,
          selectionIndicator: false,
          shouldAnimate: false,
          requestRenderMode: true,
          maximumRenderTimeChange: Number.POSITIVE_INFINITY,
        });

        // Keep GPU load reasonable on high-DPI phones so the page stays responsive
        viewer.resolutionScale = Math.min(window.devicePixelRatio || 1, 1.5);
        viewer.scene.backgroundColor = Cesium.Color.fromCssColorString("#040914");
        viewer.scene.globe.baseColor = Cesium.Color.fromCssColorString("#071122");
        viewer.scene.globe.showGroundAtmosphere = true;
        if (viewer.scene.skyAtmosphere) {
          viewer.scene.skyAtmosphere.brightnessShift = -0.15;
          viewer.scene.skyAtmosphere.saturationShift = 0.1;
        }
        viewer.scene.globe.depthTestAgainstTerrain = false;

        // Notify user instead of silently failing if base tiles fail to load
        let tileWarned = false;
        imageryProvider.errorEvent.addEventListener(() => {
          if (!tileWarned) {
            tileWarned = true;
            onMapWarningRef.current?.(
              "Some map tiles could not be loaded. Check your network or Cesium Ion token."
            );
          }
        });

        const creditContainer = viewer.cesiumWidget.creditContainer as HTMLElement;
        if (creditContainer) {
          creditContainer.style.opacity = "0.45";
          creditContainer.style.fontSize = "10px";
          creditContainer.style.bottom = "4px";
        }

        handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
        handler.setInputAction(
          (movement: { position: import("cesium").Cartesian2 }) => {
            if (viewer.isDestroyed()) return;
            const picked = viewer.scene.pick(movement.position);
            if (!Cesium.defined(picked) || !picked.id) {
              onSelectLiveAircraftRef.current(null);
              return;
            }
            const entity = picked.id as import("cesium").Entity;
            const props = entity.properties;
            if (!props) return;
            const kind = props.kind?.getValue(Cesium.JulianDate.now());
            if (kind === "live-aircraft") {
              const payload = props.aircraft?.getValue(
                Cesium.JulianDate.now()
              ) as LiveAircraft;
              if (payload) onSelectLiveAircraftRef.current(payload);
            } else if (kind === "journey-leg") {
              const legId = props.legId?.getValue(Cesium.JulianDate.now()) as string;
              if (legId) onSelectLegRef.current(legId);
            }
          },
          Cesium.ScreenSpaceEventType.LEFT_CLICK
        );

        viewerRef.current = viewer;
        setViewerReady(true);
        viewer.scene.requestRender();
      } catch (err) {
        if (!disposed) {
          const message =
            err instanceof Error
              ? err.message
              : "Failed to initialize 3D WebGL globe.";
          setWebglError(message);
        }
      }
    }

    initViewer();

    return () => {
      disposed = true;
      if (handler && !handler.isDestroyed()) {
        handler.destroy();
      }
      if (viewerRef.current && !viewerRef.current.isDestroyed()) {
        viewerRef.current.destroy();
      }
      viewerRef.current = null;
    };
  }, []);

  // 2. Toggle live RainViewer weather radar imagery layer
  useEffect(() => {
    const viewer = viewerRef.current;
    const Cesium = cesiumRef.current;
    if (!viewerReady || !viewer || viewer.isDestroyed() || !Cesium) return;

    if (radarLayerRef.current) {
      viewer.imageryLayers.remove(radarLayerRef.current, true);
      radarLayerRef.current = null;
    }

    if (showWeatherRadar && radarFrame?.tileUrlTemplate) {
      const provider = new Cesium.UrlTemplateImageryProvider({
        url: radarFrame.tileUrlTemplate,
        maximumLevel: 7,
        credit: "RainViewer Live Weather Radar",
      });
      const layer = viewer.imageryLayers.addImageryProvider(provider);
      layer.alpha = 0.58;
      radarLayerRef.current = layer;
    }

    viewer.scene.requestRender();
  }, [viewerReady, showWeatherRadar, radarFrame]);

  // 3. Render multi-leg 3D flight arcs and airport beacons
  useEffect(() => {
    const viewer = viewerRef.current;
    const Cesium = cesiumRef.current;
    if (!viewerReady || !viewer || viewer.isDestroyed() || !Cesium) return;

    for (const entity of journeyEntitiesRef.current) {
      viewer.entities.remove(entity);
    }
    journeyEntitiesRef.current = [];

    const altitudeScale = cameraMode === "chase" ? 1 : 6;
    const visitedAirports = new Map<string, Airport>();

    for (const leg of legs) {
      const origin = resolveAirport(leg.originIata, leg);
      const dest = resolveAirport(leg.destinationIata, leg);
      if (!origin || !dest) continue;

      visitedAirports.set(origin.iata, origin);
      visitedAirports.set(dest.iata, dest);

      const isActive = leg.id === activeLegId;
      const routePoints = buildFlightRoutePoints(
        origin,
        dest,
        leg.cruiseAltitudeFt,
        72
      );

      const positions = routePoints.map((pt) =>
        Cesium.Cartesian3.fromDegrees(
          pt.lon,
          pt.lat,
          pt.altitudeFt * FEET_TO_METERS * altitudeScale
        )
      );

      const routeEntity = viewer.entities.add({
        name: `${leg.flightNumber} ${leg.originIata} → ${leg.destinationIata}`,
        properties: new Cesium.PropertyBag({ kind: "journey-leg", legId: leg.id }),
        polyline: {
          positions,
          width: isActive ? 5 : 3,
          material: isActive
            ? new Cesium.PolylineGlowMaterialProperty({
                glowPower: 0.28,
                taperPower: 1.0,
                color: Cesium.Color.fromCssColorString("#38bdf8"),
              })
            : new Cesium.PolylineDashMaterialProperty({
                color: Cesium.Color.fromCssColorString("#f59e0b").withAlpha(0.75),
                dashLength: 14,
              }),
        },
      });
      journeyEntitiesRef.current.push(routeEntity);

      if (isActive && cameraMode !== "2d") {
        const wallEntity = viewer.entities.add({
          wall: {
            positions,
            minimumHeights: routePoints.map(() => 0),
            material: Cesium.Color.fromCssColorString("#0ea5e9").withAlpha(
              cameraMode === "chase" ? 0.18 : 0.08
            ),
          },
        });
        journeyEntitiesRef.current.push(wallEntity);
      }
    }

    if (showAirports) {
      for (const airport of visitedAirports.values()) {
        const marker = viewer.entities.add({
          position: Cesium.Cartesian3.fromDegrees(airport.lon, airport.lat, 500),
          point: {
            pixelSize: 9,
            color: Cesium.Color.fromCssColorString("#38bdf8"),
            outlineColor: Cesium.Color.fromCssColorString("#040914"),
            outlineWidth: 2,
          },
          label: {
            text: airport.iata,
            font: "600 12px ui-sans-serif, system-ui, sans-serif",
            fillColor: Cesium.Color.fromCssColorString("#f8fafc"),
            showBackground: true,
            backgroundColor: Cesium.Color.fromCssColorString("#0b1528").withAlpha(0.82),
            backgroundPadding: new Cesium.Cartesian2(6, 4),
            pixelOffset: new Cesium.Cartesian2(0, -18),
            verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
        });
        journeyEntitiesRef.current.push(marker);
      }
    }

    viewer.scene.requestRender();
  }, [viewerReady, legs, activeLegId, showAirports, cameraMode]);

  // 4. Update active aircraft position & 3D chase camera
  useEffect(() => {
    const viewer = viewerRef.current;
    const Cesium = cesiumRef.current;
    if (!viewerReady || !viewer || viewer.isDestroyed() || !Cesium) return;

    const activeLeg = legs.find((l) => l.id === activeLegId);
    if (!activeLeg || !activeTelemetry) {
      if (planeEntityRef.current) {
        viewer.entities.remove(planeEntityRef.current);
        planeEntityRef.current = null;
      }
      if (cameraMode === "chase") {
        viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
      }
      viewer.scene.requestRender();
      return;
    }

    const altitudeScale = cameraMode === "chase" ? 1 : 6;
    const altitudeMeters =
      Math.max(500, activeTelemetry.altitudeFt * FEET_TO_METERS) * altitudeScale;
    const position = Cesium.Cartesian3.fromDegrees(
      activeTelemetry.lon,
      activeTelemetry.lat,
      altitudeMeters
    );

    const tag = activeTelemetry.isLivePosition ? "LIVE" : "EST";
    const callout = `${activeLeg.flightNumber} [${tag}] · ${activeTelemetry.altitudeFt.toLocaleString()} ft · ${activeTelemetry.groundSpeedKts} kts`;
    const rotationRad = -Cesium.Math.toRadians(activeTelemetry.headingDeg);

    if (!planeEntityRef.current) {
      planeEntityRef.current = viewer.entities.add({
        position,
        billboard: {
          image: ACTIVE_PLANE_ICON,
          width: 34,
          height: 34,
          rotation: rotationRad,
          alignedAxis: Cesium.Cartesian3.UNIT_Z,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text: callout,
          font: "600 11px ui-monospace, SFMono-Regular, Menlo, monospace",
          fillColor: Cesium.Color.fromCssColorString("#e0f2fe"),
          showBackground: true,
          backgroundColor: Cesium.Color.fromCssColorString("#081326").withAlpha(0.88),
          backgroundPadding: new Cesium.Cartesian2(8, 5),
          pixelOffset: new Cesium.Cartesian2(0, -26),
          verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
    } else {
      planeEntityRef.current.position = new Cesium.ConstantPositionProperty(position);
      if (planeEntityRef.current.billboard) {
        planeEntityRef.current.billboard.rotation = new Cesium.ConstantProperty(
          rotationRad
        );
      }
      if (planeEntityRef.current.label) {
        planeEntityRef.current.label.text = new Cesium.ConstantProperty(callout);
      }
    }

    if (cameraMode === "chase") {
      const headingRad = Cesium.Math.toRadians(activeTelemetry.headingDeg);
      const pitchRad = Cesium.Math.toRadians(-18);
      const rangeMeters = 65_000;
      viewer.camera.lookAt(
        position,
        new Cesium.HeadingPitchRange(headingRad, pitchRad, rangeMeters)
      );
    }

    viewer.scene.requestRender();
  }, [viewerReady, legs, activeLegId, activeTelemetry, cameraMode]);

  // 5. Handle camera mode transitions & recenter (avoids resetting camera every minute)
  useEffect(() => {
    const viewer = viewerRef.current;
    const Cesium = cesiumRef.current;
    if (!viewerReady || !viewer || viewer.isDestroyed() || !Cesium) return;

    const activeLeg = legs.find((l) => l.id === activeLegId) ?? legs[0];
    const origin = activeLeg ? resolveAirport(activeLeg.originIata, activeLeg) : undefined;
    const dest = activeLeg ? resolveAirport(activeLeg.destinationIata, activeLeg) : undefined;
    const routeKey = origin && dest ? `${origin.iata}-${dest.iata}` : "default";
    const cameraKey = `${cameraMode}:${activeLeg?.id ?? "none"}:${routeKey}:${recenterSignal}`;

    if (cameraKey === lastCameraKeyRef.current) {
      return;
    }
    lastCameraKeyRef.current = cameraKey;

    if (cameraMode === "2d") {
      viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
      if (viewer.scene.mode !== Cesium.SceneMode.SCENE2D) {
        viewer.scene.morphTo2D(0);
      }
    } else if (viewer.scene.mode !== Cesium.SceneMode.SCENE3D) {
      viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
      viewer.scene.morphTo3D(0);
    }

    if (cameraMode !== "chase") {
      viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
      if (origin && dest) {
        const midLat = (origin.lat + dest.lat) / 2;
        const midLon = (origin.lon + dest.lon) / 2;
        viewer.camera.flyTo({
          destination: Cesium.Cartesian3.fromDegrees(midLon, midLat - 4, 8_200_000),
          orientation: {
            heading: 0,
            pitch: Cesium.Math.toRadians(-82),
            roll: 0,
          },
          duration: 1.0,
        });
      } else {
        viewer.camera.flyTo({
          destination: Cesium.Cartesian3.fromDegrees(-2.5, 49.0, 7_500_000),
          orientation: {
            heading: 0,
            pitch: Cesium.Math.toRadians(-85),
            roll: 0,
          },
          duration: 0.9,
        });
      }
    }

    viewer.scene.requestRender();
  }, [viewerReady, cameraMode, activeLegId, legs, recenterSignal]);

  // 6. Render live OpenSky ADS-B aircraft layer
  useEffect(() => {
    const viewer = viewerRef.current;
    const Cesium = cesiumRef.current;
    if (!viewerReady || !viewer || viewer.isDestroyed() || !Cesium) return;

    for (const entity of liveAircraftEntitiesRef.current) {
      viewer.entities.remove(entity);
    }
    liveAircraftEntitiesRef.current = [];

    if (showLiveRadar) {
      for (const ac of liveAircraft) {
        const entity = viewer.entities.add({
          position: Cesium.Cartesian3.fromDegrees(
            ac.lon,
            ac.lat,
            Math.max(300, ac.altitudeFt * FEET_TO_METERS)
          ),
          properties: new Cesium.PropertyBag({
            kind: "live-aircraft",
            aircraft: ac,
          }),
          billboard: {
            image: RADAR_PLANE_ICON,
            width: 20,
            height: 20,
            rotation: -Cesium.Math.toRadians(ac.headingDeg),
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
        });
        liveAircraftEntitiesRef.current.push(entity);
      }
    }

    viewer.scene.requestRender();
  }, [viewerReady, showLiveRadar, liveAircraft]);

  // 7. Render NOAA SIGMET airspace hazard polygons
  useEffect(() => {
    const viewer = viewerRef.current;
    const Cesium = cesiumRef.current;
    if (!viewerReady || !viewer || viewer.isDestroyed() || !Cesium) return;

    for (const entity of hazardEntitiesRef.current) {
      viewer.entities.remove(entity);
    }
    hazardEntitiesRef.current = [];

    if (showHazards) {
      for (const hazard of hazards) {
        const cssColor = hazardColorHex(hazard.hazard);
        const fill = Cesium.Color.fromCssColorString(cssColor).withAlpha(0.18);
        const outline = Cesium.Color.fromCssColorString(cssColor).withAlpha(0.75);

        for (const ring of hazard.polygons) {
          if (ring.length < 3) continue;
          const flatCoords: number[] = [];
          for (const [lon, lat] of ring) {
            flatCoords.push(lon, lat);
          }

          const entity = viewer.entities.add({
            name: `${hazard.hazard}${hazard.fir ? ` (${hazard.fir})` : ""}`,
            polygon: {
              hierarchy: Cesium.Cartesian3.fromDegreesArray(flatCoords),
              material: fill,
              outline: true,
              outlineColor: outline,
              outlineWidth: 1.5,
              height: 0,
            },
          });
          hazardEntitiesRef.current.push(entity);
        }
      }
    }

    viewer.scene.requestRender();
  }, [viewerReady, showHazards, hazards]);

  if (webglError) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-[#040914] p-6 text-center text-slate-300">
        <div className="max-w-md rounded-2xl border border-slate-800 bg-slate-900/80 p-6 backdrop-blur-xl">
          <p className="text-sm font-semibold text-amber-400">3D Globe Unavailable</p>
          <p className="mt-2 text-xs text-slate-400">{webglError}</p>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      id="cesium-globe-container"
      className="h-full w-full bg-[#040914]"
      aria-label="Interactive 3D CesiumJS flight globe"
    />
  );
}
