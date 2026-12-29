import { resolveAirport } from "@/lib/airports";
import type { ComputedLeg } from "@/lib/types";

export function Jet({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" className={className} viewBox="0 0 36 36">
      <path
        fill="currentColor"
        d="M2 10.5l2 .2 4.1 5 7.1-.6L10 2l3-.2 9.6 13 8.2.5q4.2.6 4.2 2.7t-4.2 2.7l-8.2.5-9.6 13-3-.2 5.2-13.1-7.1-.6-4.1 5-2 .2 1.5-7.5Z"
      />
    </svg>
  );
}

type Point = { x: number; y: number };
const position = ({ x, y }: Point) => ({
  left: x / 10 + "%",
  top: y / 4 + "%",
});
const mix = (a: Point, b: Point, t: number) => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
});
const project = (lat: number, lon: number) => ({
  x: 139 + (lon + 2.275) * 30.9,
  y: 263 - (lat - 53.3537) * 54,
});

export default function RouteMap({
  legs,
  open,
}: {
  legs: ComputedLeg[];
  open: () => void;
}) {
  const stops = legs.flatMap((leg, i) => [
    ...(i && legs[i - 1].destinationIata === leg.originIata
      ? []
      : [leg.originIata]),
    leg.destinationIata,
  ]);
  const points = stops.map((code) => {
    const airport = legs.map((l) => resolveAirport(code, l)).find(Boolean);
    return airport ? project(airport.lat, airport.lon) : null;
  });
  // Outside the regional artwork, use a schematic instead of misplaced pins.
  const regional = points.every(
    (p, i) =>
      p &&
      p.x > 60 &&
      p.x < 940 &&
      p.y > 65 &&
      p.y < 305 &&
      points
        .slice(0, i)
        .every((q) => q && Math.hypot(q.x - p.x, q.y - p.y) > 140),
  );
  const coords = points.map((p, i) =>
    regional && p ? p : { x: 105 + (790 * i) / (stops.length - 1), y: 220 },
  );
  let index = 0;
  const paths = legs.map((leg, i) => {
    if (i && legs[i - 1].destinationIata !== leg.originIata) index++;
    const a = coords[index++],
      b = coords[index];
    const control = {
      x: (a.x + b.x) / 2,
      y: Math.max(
        10,
        Math.min(a.y, b.y) - Math.min(90, Math.abs(a.x - b.x) * 0.3),
      ),
    };
    const t = leg.progress;
    const mid = mix(a, control, t),
      end = mix(mid, mix(control, b, t), t);
    const path = (c: Point, p: Point) =>
      `M${a.x} ${a.y}Q${c.x} ${c.y} ${p.x} ${p.y}`;
    return (
      <g key={leg.id}>
        <path className="togo" d={path(control, b)} />
        {t > 0 && <path className="flown" d={path(mid, end)} />}
        {leg.status === "in_flight" && (
          <g
            transform={`translate(${end.x} ${end.y}) rotate(${(Math.atan2(end.y - mid.y, end.x - mid.x) * 180) / Math.PI})`}
          >
            <foreignObject x="-100" y="-100" width="200" height="200">
              <Jet className="jet" />
            </foreignObject>
          </g>
        )}
      </g>
    );
  });
  return (
    <button
      className="cartography"
      onClick={open}
      aria-label={"Open 3D globe. Estimated route " + stops.join(" to ")}
    >
      {regional && <span className="base" />}
      <svg className="paths" viewBox="0 0 1000 400">
        {paths}
      </svg>
      {regional && (
        <>
          <span className="geo sea" style={{ left: "32%", top: "56%" }}>
            North Sea
          </span>
          <span className="geo sea" style={{ left: "76%", top: "52%" }}>
            Baltic Sea
          </span>
        </>
      )}
      {coords.map((p, i) => (
        <span key={i}>
          <i className={i ? "dot" : "dot orig"} style={position(p)} />
          <span className="place" style={position(p)}>
            {stops[i]}
          </span>
        </span>
      ))}
    </button>
  );
}
