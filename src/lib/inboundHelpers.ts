const REG_PATTERN = /^[A-Z0-9-]{2,12}$/;
const FLIGHT_CODE_PATTERN = /^[A-Z0-9]{2,3}\d{1,4}[A-Z]?$/;

/**
 * Normalize and validate an aircraft tail registration (e.g. "ph-exa" -> "PH-EXA").
 * Rejects placeholders like "N/A" and invalid characters.
 */
export function normalizeRegistration(raw?: string | null): string | undefined {
  if (typeof raw !== "string") return undefined;
  const cleaned = raw.trim().toUpperCase();
  if (!cleaned || cleaned === "N/A" || !REG_PATTERN.test(cleaned)) {
    return undefined;
  }
  return cleaned;
}

/**
 * Build a direct external Flightradar24 tracking URL.
 * Prefers the physical aircraft registration page, falling back to the flight page.
 */
export function buildFlightradar24Url(params: {
  registration?: string | null;
  flightNumber?: string | null;
}): string | null {
  const reg = normalizeRegistration(params.registration);
  if (reg) {
    return `https://www.flightradar24.com/data/aircraft/${encodeURIComponent(reg.toLowerCase())}`;
  }

  const rawFlight = typeof params.flightNumber === "string"
    ? params.flightNumber.trim().toUpperCase().replace(/[\s-]+/g, "")
    : "";
  if (rawFlight && FLIGHT_CODE_PATTERN.test(rawFlight)) {
    return `https://www.flightradar24.com/data/flights/${encodeURIComponent(rawFlight.toLowerCase())}`;
  }

  return null;
}

/** Format a UTC ISO timestamp as a short relative age label (e.g. "18s ago", "2m ago"). */
export function formatRelativeAge(iso?: string, nowMs: number = Date.now()): string | null {
  if (!iso) return null;
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) return null;
  const diffSec = Math.max(0, Math.round((nowMs - ms) / 1000));
  if (diffSec < 10) return "just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.round(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  return `${Math.round(mins / 60)}h ago`;
}
