import { describe, expect, it } from "vitest";
import {
  estimateCphWalkTime,
  isKnownGate,
  parseCphGate,
} from "../cphTransfer";

describe("cphTransfer estimator", () => {
  it("recognizes known vs placeholder gate values", () => {
    expect(isKnownGate("A18")).toBe(true);
    expect(isKnownGate("Gate B3A")).toBe(true);
    expect(isKnownGate("TBD")).toBe(false);
    expect(isKnownGate("  ")).toBe(false);
    expect(isKnownGate("--")).toBe(false);
    expect(isKnownGate("N/A")).toBe(false);
  });

  it("parses CPH gates across piers A–F and flags non-Schengen gates", () => {
    expect(parseCphGate("a18")).toEqual({
      label: "A18",
      pier: "A",
      number: 18,
      suffix: "",
      isNonSchengen: false,
    });
    expect(parseCphGate("Gate B3A")).toEqual({
      label: "B3A",
      pier: "B",
      number: 3,
      suffix: "A",
      isNonSchengen: false,
    });
    expect(parseCphGate("C26")?.isNonSchengen).toBe(true);
    expect(parseCphGate("C10")?.isNonSchengen).toBe(false);
    expect(parseCphGate("D101")?.isNonSchengen).toBe(true);
    expect(parseCphGate("D2")?.isNonSchengen).toBe(false);
    expect(parseCphGate("E118")?.isNonSchengen).toBe(true);
    expect(parseCphGate("E4")?.isNonSchengen).toBe(false);
    expect(parseCphGate("F101")?.isNonSchengen).toBe(true);
    expect(parseCphGate("F8")?.isNonSchengen).toBe(false);
    expect(parseCphGate("G12")).toBeNull();
    expect(parseCphGate("12")).toBeNull();
  });

  it("estimates walk times calibrated against CPH interactive map samples", () => {
    const a18ToB5 = estimateCphWalkTime("A18", "B5", "none");
    expect(a18ToB5.walkMinutes).toBe(9);
    expect(a18ToB5.requiresPassportControl).toBe(false);

    const b5ToC26 = estimateCphWalkTime("B5", "C26", "exiting");
    expect(b5ToC26.walkMinutes).toBe(14);
    expect(b5ToC26.requiresPassportControl).toBe(true);

    const c26ToA18 = estimateCphWalkTime("C26", "A18", "entering");
    expect(c26ToA18.walkMinutes).toBe(19);
    expect(c26ToA18.requiresPassportControl).toBe(true);

    const a4ToF101 = estimateCphWalkTime("A4", "F101", "exiting");
    expect(a4ToF101.walkMinutes).toBe(24);
    expect(a4ToF101.requiresPassportControl).toBe(true);
  });

  it("handles same gate, same pier, and unparseable gate formats cleanly", () => {
    expect(estimateCphWalkTime("A18", "A18", "none")).toEqual({
      walkMinutes: 0,
      requiresPassportControl: false,
      note: "Same gate",
    });

    const samePier = estimateCphWalkTime("A4", "A34", "none");
    expect(samePier.walkMinutes).toBeGreaterThanOrEqual(5);
    expect(samePier.requiresPassportControl).toBe(false);

    const bad = estimateCphWalkTime("Z99", "A18", "entering");
    expect(bad.walkMinutes).toBeNull();
    expect(bad.requiresPassportControl).toBe(true);
  });

  it("infers passport control when gate Schengen zones differ even if schengenCrossing is none", () => {
    const crossZone = estimateCphWalkTime("B5", "C26", "none");
    expect(crossZone.requiresPassportControl).toBe(true);
  });
});
