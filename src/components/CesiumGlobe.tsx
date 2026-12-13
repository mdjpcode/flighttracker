"use client";

import { useEffect, useRef, useState } from "react";
import { getAirport } from "@/lib/airports";
import { buildFlightRoutePoints } from "@/lib/flightMath";
import type {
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
  showWeatherRadar: boolean;
  showAirports: boolean;
  showLiveRadar: boolean;
  radarFrame: RadarFrame | null;
  liveAircraft: LiveAircraft[];
  onSelectLiveAircraft: (aircraft: LiveAircraft | null) => void;
  onSelectLeg: (legId: string) => void;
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

type CesiumModule = typeof import("cesium");

export default function CesiumGlobe({
  legs,
  activeLegId,
  activeTelemetry,
  cameraMode,
  showWeatherRadar,
  showAirports,
  showLiveRadar,
  radarFrame,
  liveAircraft,
  onSelectLiveAircraft,
  onSelectLeg,
}: CesiumGlobeProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<import("cesium").Viewer | null>(null);
  const cesiumRef = useRef<CesiumModule | null>(null);
  const radarLayerRef = useRef<import("cesium").ImageryLayer | null>(null);
  const journeyEntitiesRef = useRef<import("cesium").Entity[]>([]);
  const planeEntityRef = useRef<import("cesium").Entity | null>(null);
  const liveAircraftEntitiesRef = useRef<import("cesium").Entity[]>([]);
  const [viewerReady, setViewerReady] = useState(false);
  const [webglError, setWebglError] = useState<string | null>(null);

  const onSelectLiveAircraftRef = useRef(onSelectLiveAircraft);
  const onSelectLegRef = useRef(onSelectLeg);
  useEffect(() => {
    onSelectLiveAircraftRef.current = onSelectLiveAircraft;
    onSelectLegRef.current = onSelectLeg;
  }, [onSelectLiveAircraft, onSelectLeg]);

  // 1. Initialize Cesium Viewer once
  useEffect(() => {
    let disposed = false;

    async function initViewer() {
      if (!containerRef.current) return;

      try {
        (window as unknown as { CESIUM_BASE_URL?: string }).CESIUM_BASE_URL =
          "/cesium";
        const Cesium = await import("cesium");
        if (disposed || !containerRef.current) return;

        cesiumRef.current = Cesium;

        const ionToken = process.env.NEXT_PUBLIC_CESIUM_ION_TOKEN?.trim();
        if (ionToken) {
          Cesium.Ion.defaultAccessToken = ionToken;
        }

        const baseLayer = ionToken
          ? Cesium.ImageryLayer.fromProviderAsync(
              Cesium.createWorldImageryAsync({
                style: Cesium.IonWorldImageryStyle.AERIAL_WITH_LABELS,
              })
            )
          : new Cesium.ImageryLayer(
              new Cesium.OpenStreetMapImageryProvider({
                url: "https://tile.openstreetmap.org/",
              })
            );

        const viewer = new Cesium.Viewer(containerRef.current, {
          baseLayer,
          ...(ionToken ? { terrain: Cesium.Terrain.fromWorldTerrain() } : {}),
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
          shouldAnimate: true,
          requestRenderMode: false,
        });

        viewer.scene.backgroundColor = Cesium.Color.fromCssColorString("#040914");
        viewer.scene.globe.baseColor = Cesium.Color.fromCssColorString("#071122");
        viewer.scene.globe.showGroundAtmosphere = true;
        if (viewer.scene.skyAtmosphere) {
          viewer.scene.skyAtmosphere.brightnessShift = -0.15;
          viewer.scene.skyAtmosphere.saturationShift = 0.1;
        }
        viewer.scene.globe.depthTestAgainstTerrain = false;

        // Subtle crisp credit footer styling
        const creditContainer = viewer.cesiumWidget.creditContainer as HTMLElement;
        if (creditContainer) {
          creditContainer.style.opacity = "0.45";
          creditContainer.style.fontSize = "10px";
          creditContainer.style.bottom = "4px";
        }

        // Click handler for aircraft and leg entities
        const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
        handler.setInputAction((movement: { position: import("cesium").Cartesian2 }) => {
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
            const payload = props.aircraft?.getValue(Cesium.JulianDate.now()) as LiveAircraft;
            if (payload) onSelectLiveAircraftRef.current(payload);
          } else if (kind === "journey-leg") {
            const legId = props.legId?.getValue(Cesium.JulianDate.now()) as string;
            if (legId) onSelectLegRef.current(legId);
          }
        }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

        viewerRef.current = viewer;
        setViewerReady(true);

        return () => {
          handler.destroy();
        };
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to initialize 3D WebGL globe.";
        setWebglError(message);
      }
    }

    initViewer();

    return () => {
      disposed = true;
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
    const visitedAirports = new Set<string>();

    for (const leg of legs) {
      const origin = getAirport(leg.originIata);
      const dest = getAirport(leg.destinationIata);
      if (!origin || !dest) continue;

      visitedAirports.add(origin.iata);
      visitedAirports.add(dest.iata);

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

      // Glowing 3D route polyline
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

      // Vertical translucent altitude ribbon for the active leg
      if (isActive) {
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

    // Airport markers
    if (showAirports) {
      for (const iata of visitedAirports) {
        const airport = getAirport(iata);
        if (!airport) continue;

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

    const callout = `${activeLeg.flightNumber} · ${activeTelemetry.altitudeFt.toLocaleString()} ft · ${activeTelemetry.groundSpeedKts} kts`;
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
        planeEntityRef.current.billboard.rotation = new Cesium.ConstantProperty(rotationRad);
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
  }, [viewerReady, legs, activeLegId, activeTelemetry, cameraMode]);

  // 5. Handle camera mode transitions (Globe / 3D Chase / 2D)
  useEffect(() => {
    const viewer = viewerRef.current;
    const Cesium = cesiumRef.current;
    if (!viewerReady || !viewer || viewer.isDestroyed() || !Cesium) return;

    if (cameraMode === "2d") {
      viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
      viewer.scene.morphTo2D(0.8);
    } else {
      viewer.scene.morphTo3D(0.8);
    }

    if (cameraMode !== "chase") {
      viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
      const activeLeg = legs.find((l) => l.id === activeLegId) ?? legs[0];
      const origin = activeLeg ? getAirport(activeLeg.originIata) : undefined;
      const dest = activeLeg ? getAirport(activeLeg.destinationIata) : undefined;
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
          duration: 1.2,
        });
      } else {
        viewer.camera.flyTo({
          destination: Cesium.Cartesian3.fromDegrees(-2.5, 49.0, 7_500_000),
          orientation: {
            heading: 0,
            pitch: Cesium.Math.toRadians(-85),
            roll: 0,
          },
          duration: 1.0,
        });
      }
    }
  }, [viewerReady, cameraMode, activeLegId, legs]);

  // 6. Render live OpenSky ADS-B aircraft layer
  useEffect(() => {
    const viewer = viewerRef.current;
    const Cesium = cesiumRef.current;
    if (!viewerReady || !viewer || viewer.isDestroyed() || !Cesium) return;

    for (const entity of liveAircraftEntitiesRef.current) {
      viewer.entities.remove(entity);
    }
    liveAircraftEntitiesRef.current = [];

    if (!showLiveRadar) return;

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
  }, [viewerReady, showLiveRadar, liveAircraft]);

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
