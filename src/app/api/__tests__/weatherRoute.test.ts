import { describe, expect, it } from "vitest";
import { assessPalangaWind, describePlainWeather } from "@/lib/weatherFormat";

describe("describePlainWeather", () => {
  it("translates aviation weather codes into plain English", () => {
    expect(describePlainWeather("-RA BR")).toBe("Light Rain, Mist");
    expect(describePlainWeather("+SN")).toBe("Heavy Snow");
    expect(describePlainWeather("TSRA")).toBe("Thunderstorms");
    expect(describePlainWeather("FG")).toBe("Fog");
    expect(describePlainWeather(undefined, "BKN")).toBe("Cloudy");
    expect(describePlainWeather(undefined, "CAVOK")).toBe("Clear");
    expect(describePlainWeather(undefined, undefined)).toBe("Dry");
  });
});

describe("assessPalangaWind", () => {
  it("reports calm conditions for light winds", () => {
    const res = assessPalangaWind({
      windDirDeg: 10,
      windSpeedKts: 6,
      windGustKts: null,
    });
    expect(res.severity).toBe("calm");
    expect(res.isOnshoreCrosswind).toBe(false);
    expect(res.crosswindKts).toBe(0);
  });

  it("flags strong westerly Baltic Sea crosswinds on runway 01/19", () => {
    const res = assessPalangaWind({
      windDirDeg: 277, // 90 deg perpendicular to 007° runway
      windSpeedKts: 22,
      windGustKts: 32,
    });
    expect(res.isOnshoreCrosswind).toBe(true);
    expect(res.crosswindKts).toBe(22);
    expect(res.gustCrosswindKts).toBe(32);
    expect(res.severity).toBe("severe");
  });

  it("flags moderate breezes appropriately", () => {
    const res = assessPalangaWind({
      windDirDeg: 240,
      windSpeedKts: 14,
      windGustKts: null,
    });
    expect(res.severity).toBe("breezy");
  });
});
