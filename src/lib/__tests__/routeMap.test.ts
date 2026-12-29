import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import RouteMap from "../../components/RouteMap";
import { mapAviationStackToLeg } from "../aviationStack";
import { computeJourneyLegs } from "../connectionRisk";

function route(origin: string, destination: string) {
  const now = Date.parse("2026-01-01T09:00Z");
  const leg = mapAviationStackToLeg(
    {
      flight: { iata: "SK540" },
      flight_status: "active",
      departure: { iata: origin, scheduled: "2026-01-01T08:00Z" },
      arrival: { iata: destination, scheduled: "2026-01-01T10:00Z" },
    },
    now,
  )!;
  return renderToStaticMarkup(
    createElement(RouteMap, {
      legs: computeJourneyLegs([leg], now),
      open: () => {},
    }),
  );
}

it("shows the regional map and plane for an active flight", () => {
  const html = route("MAN", "CPH");
  expect(html).toContain('class="base"');
  expect(html).toContain('class="jet"');
  expect(html).toContain('class="flown"');
});

it("uses a schematic for routes outside the artwork", () => {
  const html = route("JFK", "LAX");
  expect(html).not.toContain('class="base"');
  expect(html).toContain("Estimated route JFK to LAX");
  expect(html).not.toContain("NaN");
});
