import { describe, expect, it, vi } from "vitest";
import { fetchWithTimeout, safeReadJson, sanitizeErrorMessage } from "../http";

describe("http helpers", () => {
  it("redacts sensitive query parameters and bearer tokens from error strings", () => {
    const scrubbed = sanitizeErrorMessage(
      "Failed GET https://api.aviationstack.com/v1/flights?access_key=SECRET123&api-key=CPHSECRET API-Key: CPHHEADER x-rapidapi-key: RAPIDSECRET client_secret=XYZ Authorization: Bearer tok_abc"
    );
    expect(scrubbed).not.toContain("SECRET123");
    expect(scrubbed).not.toContain("CPHSECRET");
    expect(scrubbed).not.toContain("CPHHEADER");
    expect(scrubbed).not.toContain("RAPIDSECRET");
    expect(scrubbed).not.toContain("XYZ");
    expect(scrubbed).not.toContain("tok_abc");
    expect(scrubbed).toContain("access_key=[REDACTED]");
    expect(scrubbed).toContain("api_key=[REDACTED]");
    expect(scrubbed).toContain("API-Key: [REDACTED]");
    expect(scrubbed).toContain("x-rapidapi-key: [REDACTED]");
    expect(scrubbed).toContain("client_secret=[REDACTED]");
    expect(scrubbed).toContain("Authorization: Bearer [REDACTED]");
  });

  it("safely handles 204 No Content, empty bodies, and HTML error pages", async () => {
    expect(await safeReadJson(new Response(null, { status: 204 }))).toBeNull();
    expect(await safeReadJson(new Response("", { status: 200 }))).toBeNull();
    expect(
      await safeReadJson(new Response("<html>502 Bad Gateway</html>", { status: 502 }))
    ).toBeNull();
    expect(
      await safeReadJson<{ ok: boolean }>(
        new Response(JSON.stringify({ ok: true }), { status: 200 })
      )
    ).toEqual({ ok: true });
  });
});

it("times out even when headers arrived but the body stalls", async () => {
  const mock = vi.spyOn(globalThis, "fetch").mockImplementation(async (_, init) =>
    new Response(new ReadableStream({
      start(controller) {
        init?.signal?.addEventListener("abort", () => controller.error(init.signal?.reason));
      },
    }))
  );
  try {
    await expect(fetchWithTimeout("https://example.test", {}, 20)).rejects.toThrow(/timed out/);
  } finally {
    mock.mockRestore();
  }
});
