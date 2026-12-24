export interface RoutePreset {
  id: string;
  label: string;
  direction: "Outbound" | "Return";
  hubIata: "AMS" | "CPH";
  hubCity: string;
  originIata: "MAN" | "PLQ";
  destinationIata: "PLQ" | "MAN";
  routeCodes: [string, string, string];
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
  },
];
