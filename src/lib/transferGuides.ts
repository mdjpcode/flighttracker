import type { ConnectionAssessment } from "./types";

export interface RoutePreset {
  id: string;
  label: string;
  direction: "Outbound" | "Return";
  hubIata: "AMS" | "CPH";
  hubCity: string;
  originIata: "MAN" | "PLQ";
  destinationIata: "PLQ" | "MAN";
  routeCodes: [string, string, string];
  summary: string;
}

export const ROUTE_PRESETS: RoutePreset[] = [
  {
    id: "man-ams-plq",
    label: "MAN → AMS → PLQ",
    direction: "Outbound",
    hubIata: "AMS",
    hubCity: "Amsterdam",
    originIata: "MAN",
    destinationIata: "PLQ",
    routeCodes: ["MAN", "AMS", "PLQ"],
    summary: "Enter UK → Amsterdam, then Amsterdam → Palanga",
  },
  {
    id: "man-cph-plq",
    label: "MAN → CPH → PLQ",
    direction: "Outbound",
    hubIata: "CPH",
    hubCity: "Copenhagen",
    originIata: "MAN",
    destinationIata: "PLQ",
    routeCodes: ["MAN", "CPH", "PLQ"],
    summary: "Enter UK → Copenhagen, then Copenhagen → Palanga",
  },
  {
    id: "plq-ams-man",
    label: "PLQ → AMS → MAN",
    direction: "Return",
    hubIata: "AMS",
    hubCity: "Amsterdam",
    originIata: "PLQ",
    destinationIata: "MAN",
    routeCodes: ["PLQ", "AMS", "MAN"],
    summary: "Enter Palanga → Amsterdam, then Amsterdam → UK",
  },
  {
    id: "plq-cph-man",
    label: "PLQ → CPH → MAN",
    direction: "Return",
    hubIata: "CPH",
    hubCity: "Copenhagen",
    originIata: "PLQ",
    destinationIata: "MAN",
    routeCodes: ["PLQ", "CPH", "MAN"],
    summary: "Enter Palanga → Copenhagen, then Copenhagen → UK",
  },
];

export interface TransferChecklistStep {
  id: string;
  title: string;
  detail: string;
  emphasis?: "warning" | "info";
}

export interface HubTransferGuide {
  hubIata: string;
  hubName: string;
  directionLabel: string;
  walkTime: string;
  passportBadge: string;
  securityBadge: string;
  bagBadge: string;
  isUrgentPassport: boolean;
  isSecurityRequired: boolean;
  steps: TransferChecklistStep[];
  officialUrl?: string;
  officialLabel?: string;
}

function buildBagStep(
  hubIata: string,
  separateTickets: boolean,
  landsideHint: string
): TransferChecklistStep {
  if (separateTickets) {
    return {
      id: `${hubIata}-bags`,
      title: "Collect checked bags & re-check",
      detail: `Separate tickets: ${landsideHint}`,
      emphasis: "warning",
    };
  }
  return {
    id: `${hubIata}-bags`,
    title: "Confirm bags are checked through",
    detail:
      "On a single booking, checked bags usually transfer automatically — double-check the final destination code on your bag tag receipt.",
    emphasis: "info",
  };
}

function getAmsGuide(assessment: ConnectionAssessment): HubTransferGuide {
  const { schengenCrossing, separateTickets, effectiveBufferMinutes } = assessment;
  const isTight = effectiveBufferMinutes < assessment.minimumConnectionMinutes + 20;

  const isEntering = schengenCrossing === "entering";
  const isExiting = schengenCrossing === "exiting";
  const crossesBorder = isEntering || isExiting;

  const steps: TransferChecklistStep[] = [];

  if (crossesBorder) {
    steps.push({
      id: "ams-passport",
      title: isEntering
        ? "Clear Schengen passport control (entry)"
        : "Clear Schengen passport control (exit)",
      detail: isEntering
        ? "Non-Schengen gates (D1–D57, E, F, G, H) → Schengen gates (B, C, D59+, M). UK/non-EU passports complete EU EES registration. Children under 14 cannot use eGates (under 12: manned desk only; ages 12–13: kiosk then manned desk)."
        : "Schengen gates (B, C, D59+, M) → Non-Schengen gates (D1–D57, E, F, G, H). Children under 14 cannot use eGates — go straight to the manned desk together.",
      emphasis: "warning",
    });
  }

  steps.push({
    id: "ams-walk",
    title: "Follow yellow signs to your next pier",
    detail:
      "Schiphol is one connected terminal (no shuttle train needed). Allow 10–20 min walking (up to 25 min for far piers). Check Pier D levels closely: lower D (D1–D57) is non-Schengen, upper D (D59+) is Schengen.",
  });

  if (separateTickets) {
    steps.push(
      buildBagStep(
        "ams",
        true,
        "exit through border control to baggage claim, walk to the departure hall to drop bags, then re-clear security and passport control if required."
      )
    );
  } else {
    steps.push({
      id: "ams-security",
      title: "Security check",
      detail: isExiting
        ? "No security re-check when arriving from Schengen (e.g. Palanga) and staying airside."
        : "Usually no security re-check for UK arrivals, though always follow the yellow signs after leaving the aircraft.",
    });
    steps.push(buildBagStep("ams", false, ""));
  }

  if (isTight && !separateTickets) {
    steps.push({
      id: "ams-fasttrack",
      title: "Ask about the Short Connection Pass",
      detail:
        "If your connection is tight, scan your boarding pass at transfer checkpoints or tell Schiphol staff — fast-track access may be available.",
      emphasis: "warning",
    });
  }

  return {
    hubIata: "AMS",
    hubName: "Amsterdam Schiphol (AMS)",
    directionLabel: isEntering
      ? "UK → Schengen (entry)"
      : isExiting
        ? "Schengen → UK (exit)"
        : separateTickets
          ? "Self-transfer"
          : "Airside transfer",
    walkTime: "10–20 min walk",
    passportBadge: crossesBorder ? "Passport control + EES" : "No border check",
    securityBadge: separateTickets
      ? "Security re-check"
      : isExiting
        ? "No security re-check"
        : "Usually no re-check",
    bagBadge: separateTickets ? "Collect & re-check" : "Bags checked through",
    isUrgentPassport: crossesBorder,
    isSecurityRequired: separateTickets,
    steps,
    officialUrl: "https://www.schiphol.nl/en/transfers/",
    officialLabel: "Schiphol transfer info",
  };
}

function getCphGuide(assessment: ConnectionAssessment): HubTransferGuide {
  const { schengenCrossing, separateTickets } = assessment;
  const isEntering = schengenCrossing === "entering";
  const isExiting = schengenCrossing === "exiting";
  const crossesBorder = isEntering || isExiting;

  const steps: TransferChecklistStep[] = [];

  if (isEntering && !separateTickets) {
    steps.push({
      id: "cph-security",
      title: "Clear transfer security",
      detail:
        "Arrivals from the UK (non-Schengen) must pass security before entering Schengen. Liquids over 100 ml must be sealed in a STEB duty-free bag with receipt visible.",
      emphasis: "warning",
    });
  } else if (!separateTickets && isExiting) {
    steps.push({
      id: "cph-security",
      title: "No transfer security needed",
      detail:
        "Arrivals from Lithuania (Schengen) exit directly into the airside departures area — walk straight towards passport control.",
    });
  }

  if (crossesBorder) {
    steps.push({
      id: "cph-passport",
      title: isEntering
        ? "Clear Schengen passport control (entry)"
        : "Clear Schengen passport control (exit)",
      detail: isEntering
        ? "UK/non-EU passports complete EU EES kiosk registration before the manned desk. eGates are 18+ EU/EEA/CH only — families with children under 18 use manned desks together (EU-only: 'EU, EEA & CH'; mixed/UK: 'All Passports')."
        : "Non-Schengen gates (UK) are behind passport control on piers C, D, or E. Main checkpoint is near C gates, with a second crossing near E gates (often shorter). eGates are 18+ EU/EEA/CH only — keep the family together at the manned desk.",
      emphasis: "warning",
    });
  }

  steps.push({
    id: "cph-walk",
    title: "Walk to your pier & watch the screens",
    detail:
      "All gates (piers A–F) share one connected airside area — allow 10–15 min walking to far gates. CPH makes no loudspeaker announcements for 'Go to gate' or 'Boarding', so keep checking the departure screens.",
    emphasis: "info",
  });

  if (separateTickets) {
    steps.push(
      buildBagStep(
        "cph",
        true,
        "exit to Terminal 3 arrivals to collect checked bags, check in / drop bags again, pass central security, and clear passport control if flying to the UK."
      )
    );
  } else {
    steps.push(buildBagStep("cph", false, ""));
  }

  return {
    hubIata: "CPH",
    hubName: "Copenhagen Airport (CPH)",
    directionLabel: isEntering
      ? "UK → Schengen (entry)"
      : isExiting
        ? "Schengen → UK (exit)"
        : separateTickets
          ? "Self-transfer"
          : "Airside transfer",
    walkTime: "10–15 min walk",
    passportBadge: crossesBorder ? "Passport control + EES" : "No border check",
    securityBadge: separateTickets
      ? "Central security re-check"
      : isEntering
        ? "Security re-check"
        : "No security re-check",
    bagBadge: separateTickets ? "Collect & re-check" : "Bags checked through",
    isUrgentPassport: crossesBorder,
    isSecurityRequired: isEntering || separateTickets,
    steps,
    officialUrl: "https://www.cph.dk/en/flight-information/transfer",
    officialLabel: "CPH transfer info",
  };
}

/**
 * Return a focused, actionable transfer checklist for a connection.
 * Tailored in full for Amsterdam (AMS) and Copenhagen (CPH), with a clean fallback for other airports.
 */
export function getTransferGuide(assessment: ConnectionAssessment): HubTransferGuide {
  if (assessment.airportIata === "AMS") {
    return getAmsGuide(assessment);
  }
  if (assessment.airportIata === "CPH") {
    return getCphGuide(assessment);
  }

  const crossesBorder =
    assessment.schengenCrossing !== "none" || assessment.isInternationalTransfer;

  const steps: TransferChecklistStep[] = [];
  if (assessment.airportChange) {
    steps.push({
      id: "generic-airport",
      title: `Ground transfer: ${assessment.airportIata} → ${assessment.toAirportIata}`,
      detail:
        "Different arrival and departure airports. Collect bags, travel between airports, check in again, and pass security.",
      emphasis: "warning",
    });
  } else {
    if (crossesBorder) {
      steps.push({
        id: "generic-passport",
        title: "Clear passport control",
        detail:
          "Allow extra time for border queues — children and non-EU passports generally need a manned desk.",
        emphasis: "warning",
      });
    }
    steps.push({
      id: "generic-gate",
      title: "Check departure screens for your gate",
      detail: assessment.transferNote,
    });
    steps.push(
      buildBagStep(
        assessment.airportIata.toLowerCase(),
        assessment.separateTickets,
        "collect checked bags, check in for the next flight, and re-clear security."
      )
    );
  }

  return {
    hubIata: assessment.airportIata,
    hubName: assessment.airportChange
      ? `${assessment.airportIata} → ${assessment.toAirportIata}`
      : `${assessment.airportIata} Transfer`,
    directionLabel: assessment.separateTickets ? "Self-transfer" : "Connection",
    walkTime: assessment.airportChange ? "Ground transport" : "Follow signs",
    passportBadge: crossesBorder ? "Passport control" : "Check signage",
    securityBadge: assessment.securityRecheckRequired
      ? "Security re-check"
      : "Usually no re-check",
    bagBadge:
      assessment.separateTickets || assessment.airportChange
        ? "Collect & re-check"
        : "Bags checked through",
    isUrgentPassport: crossesBorder,
    isSecurityRequired: assessment.securityRecheckRequired,
    steps,
  };
}
