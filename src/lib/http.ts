/**
 * Scrub credential query parameters or tokens from upstream error strings
 * before exposing messages in API responses or logs.
 */
export function sanitizeErrorMessage(message: string): string {
  return message
    .replace(/access_key=[^&\s"']+/gi, "access_key=[REDACTED]")
    .replace(/api[_-]key=[^&\s"']+/gi, "api_key=[REDACTED]")
    .replace(/x-api-key\s*:\s*[^\s"']+/gi, "x-api-key: [REDACTED]")
    .replace(/x-rapidapi-key\s*:\s*[^\s"']+/gi, "x-rapidapi-key: [REDACTED]")
    .replace(/(^|[\s,])api-key\s*:\s*[^\s"']+/gi, "$1API-Key: [REDACTED]")
    .replace(/client_secret=[^&\s"']+/gi, "client_secret=[REDACTED]")
    .replace(/authorization:\s*bearer\s+[^\s"']+/gi, "Authorization: Bearer [REDACTED]");
}

/**
 * Execute `fetch` with a guaranteed timeout cleanup so AbortController timers
 * never leak when requests fail or abort early.
 */
export async function fetchWithTimeout(
  url: string,
  init: RequestInit & { next?: { revalidate?: number | false } } = {},
  timeoutMs = 6000
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
    });
    // These providers return small JSON payloads. Keep the timer through the final byte.
    if (!response.body) return response;
    const bytes = await response.arrayBuffer();
    return new Response(bytes, {
      status: response.status, statusText: response.statusText, headers: response.headers,
    });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error(`Upstream request timed out after ${timeoutMs}ms`);
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Safely parse a fetch Response as JSON, returning null on 204 No Content,
 * empty bodies, or non-JSON payloads (e.g., HTML 502/504 gateway pages).
 */
export async function safeReadJson<T = unknown>(response: Response): Promise<T | null> {
  if (response.status === 204) return null;
  const text = await response.text();
  if (!text.trim()) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}
