import type { SchengenCrossing } from "./types";

export type CphPier = "A" | "B" | "C" | "D" | "E" | "F";

export interface ParsedCphGate {
  label: string;
  pier: CphPier;
  number: number;
  suffix: string;
  isNonSchengen: boolean;
}

export const CPH_MAP_URL = "https://www.cph.dk/en/practical/cph-map";

const UNKNOWN_GATE_VALUES = new Set(["", "TBD", "N/A", "NA", "-", "--", "?", "UNKNOWN"]);
const CPH_GATE_PATTERN = /^(?:GATE\s+)?([A-F])\s*(\d{1,3})([A-Z])?$/i;

/**
 * Approximate concourse junction positions (in walking minutes) along CPH's
 * connected airside spine, calibrated against sample routes checked on CPH's
 * interactive map (A18→B5: 9m, B5→C26: 20m incl. 3–8m passport control,
 * C26→A18: 24m incl. 3–8m passport control, A4→F101: 29m incl. 2–7m passport).
 */
const PIER_SPINE_MINUTES: Record<CphPier, number> = {
  F: -14,
  A: 0,
  B: 2.5,
  C: 6,
  D: 9.5,
  E: 12.5,
};

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export function isKnownGate(raw?: string | null): boolean {
  if (!raw) return false;
  const cleaned = raw.trim().toUpperCase().replace(/^GATE\s+/i, "");
  return !UNKNOWN_GATE_VALUES.has(cleaned);
}

export function normalizeGateLabel(raw?: string | null): string {
  if (!raw) return "";
  return raw.trim().toUpperCase().replace(/^GATE\s+/i, "").replace(/\s+/g, "");
}

export function parseCphGate(raw?: string | null): ParsedCphGate | null {
  if (!isKnownGate(raw)) return null;
  const match = raw!.trim().match(CPH_GATE_PATTERN);
  if (!match) return null;

  const pier = match[1].toUpperCase() as CphPier;
  const number = Number.parseInt(match[2], 10);
  const suffix = (match[3] ?? "").toUpperCase();
  if (!Number.isFinite(number)) return null;

  const isNonSchengen =
    (pier === "C" && number >= 15) ||
    (pier === "D" && number >= 100) ||
    (pier === "E" && number >= 100) ||
    (pier === "F" && number >= 100);

  return {
    label: `${pier}${number}${suffix}`,
    pier,
    number,
    suffix,
    isNonSchengen,
  };
}

function estimateGateDepthMinutes(gate: ParsedCphGate): number {
  const n = gate.number;
  switch (gate.pier) {
    case "A":
      return 1.5 + clamp01((n - 4) / 30) * 5.5;
    case "B":
      return 2.0 + clamp01((n - 3) / 16) * 4.0;
    case "C":
      if (n < 15) return 1.5 + clamp01((n - 1) / 14) * 2.5;
      return 5.5 + clamp01((n - 15) / 24) * 6.5;
    case "D":
      if (n < 100) return 1.5 + clamp01((n - 1) / 3) * 1.5;
      return 4.5 + clamp01((n - 101) / 3) * 1.5;
    case "E":
      if (n < 100) return 1.5 + clamp01((n - 1) / 34) * 4.5;
      if (n < 200) return 5.5 + clamp01((n - 101) / 35) * 4.0;
      return 8.5 + clamp01((n - 227) / 10) * 2.0;
    case "F":
      if (n < 100) return 4.5 + clamp01((n - 4) / 6) * 2.0;
      return 8.0 + clamp01((n - 101) / 3) * 1.5;
  }
}

export interface CphWalkEstimate {
  walkMinutes: number | null;
  requiresPassportControl: boolean;
  note: string;
}

export function estimateCphWalkTime(
  fromGateRaw: string,
  toGateRaw: string,
  schengenCrossing: SchengenCrossing = "none"
): CphWalkEstimate {
  const from = parseCphGate(fromGateRaw);
  const to = parseCphGate(toGateRaw);

  if (!from || !to) {
    return {
      walkMinutes: null,
      requiresPassportControl: schengenCrossing !== "none",
      note: "Gate format not recognized for piers A–F; verify on CPH map.",
    };
  }

  const requiresPassportControl =
    schengenCrossing !== "none" || from.isNonSchengen !== to.isNonSchengen;

  if (from.label === to.label) {
    return {
      walkMinutes: 0,
      requiresPassportControl,
      note: "Same gate",
    };
  }

  const fromDepth = estimateGateDepthMinutes(from);
  const toDepth = estimateGateDepthMinutes(to);

  const rawMinutes =
    from.pier === to.pier
      ? Math.max(1, Math.abs(fromDepth - toDepth) + 1)
      : fromDepth + Math.abs(PIER_SPINE_MINUTES[from.pier] - PIER_SPINE_MINUTES[to.pier]) + toDepth;

  return {
    walkMinutes: Math.max(1, Math.round(rawMinutes)),
    requiresPassportControl,
    note: requiresPassportControl
      ? "Est. pier-to-pier walk (excludes passport control)"
      : "Est. pier-to-pier walk",
  };
}
