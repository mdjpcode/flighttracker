import { describe, expect, it } from "vitest";
import {
  buildOfficialCheckLinks,
  detectJourneyDateWarning,
} from "../officialLinks";

describe("buildOfficialCheckLinks", () => {
  it("builds official airline, departure/arrival boards, and FR24 links for MAN -> CPH SAS flight", () => {
    const links = buildOfficialCheckLinks({
      flightNumber: "SK540",
      callsign: "SAS540",
      originIata: "MAN",
      destinationIata: "CPH",
    });

    expect(links.map((l) => l.label)).toEqual([
      "SAS status",
      "MAN departures",
      "CPH arrivals",
      "FR24",
    ]);
    expect(links[0].url).toBe("https://www.flysas.com/en/flight-status");
    expect(links[1].url).toBe("https://www.manchesterairport.co.uk/departures/");
    expect(links[2].url).toBe("https://www.cph.dk/en/flight-information/arrivals");
    expect(links[3].url).toBe("https://www.flightradar24.com/data/flights/sk540");
  });

  it("builds AMS, PLQ, KLM, and airBaltic official links", () => {
    const klmLinks = buildOfficialCheckLinks({
      flightNumber: "KL1072",
      callsign: "KLM1072",
      originIata: "MAN",
      destinationIata: "AMS",
    });
    expect(klmLinks.find((l) => l.kind === "airline")?.url).toBe(
      "https://www.klm.com/flight-status"
    );
    expect(klmLinks.find((l) => l.kind === "airport_arr")?.url).toBe(
      "https://www.schiphol.nl/en/arrivals/"
    );

    const btLinks = buildOfficialCheckLinks({
      flightNumber: "BT342",
      callsign: "BTI342",
      originIata: "AMS",
      destinationIata: "PLQ",
    });
    expect(btLinks.find((l) => l.kind === "airline")?.url).toBe(
      "https://www.airbaltic.com/en/flight-status"
    );
    expect(btLinks.find((l) => l.kind === "airport_dep")?.url).toBe(
      "https://www.schiphol.nl/en/departures/"
    );
    expect(btLinks.find((l) => l.kind === "airport_arr")?.url).toBe(
      "https://palanga-airport.lt/en/flights/flight-schedule/"
    );
  });

  it("supports easyJet direct flight tracker numbers and ICAO callsign fallback", () => {
    const u2Links = buildOfficialCheckLinks({
      flightNumber: "U2801",
      callsign: "EZY801",
      originIata: "MAN",
      destinationIata: "CPH",
    });
    expect(u2Links.find((l) => l.kind === "airline")?.url).toBe(
      "https://www.easyjet.com/en/flight-tracker/801"
    );
  });

  it("falls back cleanly to FR24 when airline and airports are outside the curated list", () => {
    const links = buildOfficialCheckLinks({
      flightNumber: "ZZ999",
      callsign: "ZZZ999",
      originIata: "JFK",
      destinationIata: "LAX",
    });
    expect(links).toHaveLength(1);
    expect(links[0].label).toBe("FR24");
    expect(links[0].url).toBe("https://www.flightradar24.com/data/flights/zz999");
  });
});

describe("detectJourneyDateWarning", () => {
  it("returns null for same-day and normal overnight connections", () => {
    expect(
      detectJourneyDateWarning([
        {
          flightNumber: "SK540",
          flightDate: "2026-12-26",
          scheduledDepartureUtc: "2026-12-26T10:00:00.000Z",
          scheduledArrivalUtc: "2026-12-26T12:00:00.000Z",
        },
        {
          flightNumber: "SK1734",
          flightDate: "2026-12-26",
          scheduledDepartureUtc: "2026-12-26T13:30:00.000Z",
          scheduledArrivalUtc: "2026-12-26T14:40:00.000Z",
        },
      ])
    ).toBeNull();

    // Overnight 10h layover
    expect(
      detectJourneyDateWarning([
        {
          flightNumber: "SK540",
          flightDate: "2026-12-26",
          scheduledDepartureUtc: "2026-12-26T20:00:00.000Z",
          scheduledArrivalUtc: "2026-12-26T22:00:00.000Z",
        },
        {
          flightNumber: "SK1734",
          flightDate: "2026-12-27",
          scheduledDepartureUtc: "2026-12-27T08:00:00.000Z",
          scheduledArrivalUtc: "2026-12-27T09:10:00.000Z",
        },
      ])
    ).toBeNull();
  });

  it("warns when connecting legs are separated by over 24 hours", () => {
    const warning = detectJourneyDateWarning([
      {
        flightNumber: "SK540",
        flightDate: "2026-12-25",
        scheduledDepartureUtc: "2026-12-25T10:00:00.000Z",
        scheduledArrivalUtc: "2026-12-25T12:00:00.000Z",
      },
      {
        flightNumber: "SK1734",
        flightDate: "2026-12-27",
        scheduledDepartureUtc: "2026-12-27T13:30:00.000Z",
        scheduledArrivalUtc: "2026-12-27T14:40:00.000Z",
      },
    ]);
    expect(warning).toMatch(/over 24 hours apart/i);
  });

  it("warns when Flight 2 departs well before Flight 1 arrives", () => {
    const warning = detectJourneyDateWarning([
      {
        flightNumber: "SK540",
        flightDate: "2026-12-26",
        scheduledDepartureUtc: "2026-12-26T16:00:00.000Z",
        scheduledArrivalUtc: "2026-12-26T18:00:00.000Z",
      },
      {
        flightNumber: "SK1734",
        flightDate: "2026-12-26",
        scheduledDepartureUtc: "2026-12-26T12:00:00.000Z",
        scheduledArrivalUtc: "2026-12-26T13:10:00.000Z",
      },
    ]);
    expect(warning).toMatch(/departs before/i);
  });
});
