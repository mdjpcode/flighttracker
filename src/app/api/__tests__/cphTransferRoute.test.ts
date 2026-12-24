import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "../cph-transfer/route";
import { resetCphTransferCache } from "@/lib/cphTransferService";

describe("/api/cph-transfer route", () => {
  const originalKey = process.env.CPH_API_KEY;

  beforeEach(() => {
    resetCphTransferCache();
    delete process.env.CPH_API_KEY;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    if (originalKey === undefined) {
      delete process.env.CPH_API_KEY;
    } else {
      process.env.CPH_API_KEY = originalKey;
    }
  });

  it("returns 400 for missing/unknown gates or invalid schengenCrossing", async () => {
    const missing = await GET(
      new NextRequest("http://localhost/api/cph-transfer?fromGate=TBD&toGate=A18")
    );
    expect(missing.status).toBe(400);

    const badSchengen = await GET(
      new NextRequest(
        "http://localhost/api/cph-transfer?fromGate=C26&toGate=A18&schengenCrossing=bogus"
      )
    );
    expect(badSchengen.status).toBe(400);
  });

  it("returns walk estimate without calling CPH API when passport control is not required", async () => {
    process.env.CPH_API_KEY = "test_cph_key";
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const res = await GET(
      new NextRequest(
        "http://localhost/api/cph-transfer?fromGate=A18&toGate=B5&schengenCrossing=none"
      )
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      walkMinutes: number | null;
      requiresPassportControl: boolean;
      passportControl: { status: string };
    };
    expect(body.walkMinutes).toBe(9);
    expect(body.requiresPassportControl).toBe(false);
    expect(body.passportControl.status).toBe("not_required");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("returns unconfigured passport status alongside walk estimate when CPH_API_KEY is unset", async () => {
    const res = await GET(
      new NextRequest(
        "http://localhost/api/cph-transfer?fromGate=C26&toGate=A18&schengenCrossing=entering"
      )
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      walkMinutes: number | null;
      cphApiConfigured: boolean;
      passportControl: { status: string };
    };
    expect(body.walkMinutes).toBe(19);
    expect(body.cphApiConfigured).toBe(false);
    expect(body.passportControl.status).toBe("unconfigured");
  });

  it("fetches CPH Wait Time API with API-Key header, caches results, respects cooldown, and serves stale on failure", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-24T10:00:00.000Z"));
    process.env.CPH_API_KEY = "secret_cph_key";

    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "https://api.cph.dk/wait-time/v1/") {
        return new Response(
          JSON.stringify([
            {
              LocationIdentifier: "security",
              LocationName: "Security",
            },
            {
              LocationIdentifier: "passport_arr",
              LocationName: "Passport Control Arrivals",
            },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url === "https://api.cph.dk/wait-time/v1/passport_arr") {
        return new Response(
          JSON.stringify({
            LocationIdentifier: "passport_arr",
            LocationName: "Passport Control Arrivals",
            UpdatedDateTime: "2026-12-24T09:59:00.000Z",
            QueueCollection: [
              {
                QueueName: "EU / EEA",
                QueueWaitTimeInterval: { FromMinutes: 2, ToMinutes: 4 },
              },
              {
                QueueName: "All Passports",
                QueueWaitTimeInterval: { FromMinutes: 5, ToMinutes: 8 },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const first = await GET(
      new NextRequest(
        "http://localhost/api/cph-transfer?fromGate=C26&toGate=A18&schengenCrossing=entering"
      )
    );
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as {
      walkMinutes: number;
      passportControl: {
        status: string;
        minMinutes: number;
        maxMinutes: number;
        cached: boolean;
        queues: Array<{ name: string }>;
      };
    };
    expect(firstBody.walkMinutes).toBe(19);
    expect(firstBody.passportControl.status).toBe("live");
    expect(firstBody.passportControl.minMinutes).toBe(2);
    expect(firstBody.passportControl.maxMinutes).toBe(8);
    expect(firstBody.passportControl.cached).toBe(false);
    expect(firstBody.passportControl.queues).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.cph.dk/wait-time/v1/passport_arr",
      expect.objectContaining({
        headers: expect.objectContaining({ "API-Key": "secret_cph_key" }),
      })
    );

    // Within 60s cooldown, even refresh=1 returns cached result without calling upstream
    vi.advanceTimersByTime(30_000);
    const cooled = await GET(
      new NextRequest(
        "http://localhost/api/cph-transfer?fromGate=C26&toGate=A18&schengenCrossing=entering&refresh=1"
      )
    );
    const cooledBody = (await cooled.json()) as {
      passportControl: { cached: boolean };
    };
    expect(cooledBody.passportControl.cached).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // After 61s cooldown, refresh=1 hits wait-time endpoint again (reusing 24h locations cache)
    // and falls back to stale data cleanly on upstream failure
    vi.advanceTimersByTime(35_000);
    fetchMock.mockResolvedValueOnce(new Response("Upstream error", { status: 502 }));
    const stale = await GET(
      new NextRequest(
        "http://localhost/api/cph-transfer?fromGate=C26&toGate=A18&schengenCrossing=entering&refresh=1"
      )
    );
    const staleBody = (await stale.json()) as {
      passportControl: { status: string; stale: boolean; minMinutes: number; error: string };
    };
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(staleBody.passportControl.status).toBe("live");
    expect(staleBody.passportControl.stale).toBe(true);
    expect(staleBody.passportControl.minMinutes).toBe(2);
    expect(staleBody.passportControl.error).toMatch(/502/);
  });

  it("falls back to live Security wait times and typical passport estimate when GET / only lists security", async () => {
    process.env.CPH_API_KEY = "secret_cph_key";
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([{ LocationIdentifier: "security", LocationName: "Security" }]),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            LocationIdentifier: "security",
            LocationName: "Security",
            UpdatedDateTime: "2026-12-24T10:00:00.000Z",
            QueueCollection: [
              {
                QueueName: "Waiting Time T2 Queue",
                QueueWaitTimeInterval: { FromMinutes: 4, ToMinutes: 6 },
              },
              {
                QueueName: "Waiting Time T3 Queue",
                QueueWaitTimeInterval: { FromMinutes: 2, ToMinutes: 4 },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );

    const res = await GET(
      new NextRequest(
        "http://localhost/api/cph-transfer?fromGate=E136&toGate=A6&schengenCrossing=entering"
      )
    );
    const body = (await res.json()) as {
      passportControl: {
        status: string;
        minMinutes: number;
        maxMinutes: number;
        error: string;
      };
      security?: {
        status: string;
        minMinutes: number;
        maxMinutes: number;
        queues: Array<{ name: string }>;
      };
    };
    expect(body.passportControl.status).toBe("estimated");
    expect(body.passportControl.minMinutes).toBe(2);
    expect(body.passportControl.maxMinutes).toBe(8);
    expect(body.passportControl.error).toContain("security (Security)");
    expect(body.security?.status).toBe("live");
    expect(body.security?.minMinutes).toBe(2);
    expect(body.security?.maxMinutes).toBe(6);
    expect(body.security?.queues).toHaveLength(2);
  });

  it("extracts nested passport control queues when present inside security response", async () => {
    process.env.CPH_API_KEY = "secret_cph_key";
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([{ LocationIdentifier: "security", LocationName: "Security" }]),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            LocationIdentifier: "security",
            LocationName: "Security",
            UpdatedDateTime: "2026-12-24T10:00:00.000Z",
            QueueCollection: [
              {
                QueueName: "Waiting Time T2 Queue",
                QueueWaitTimeInterval: { FromMinutes: 2, ToMinutes: 4 },
              },
              {
                QueueName: "Passport Control Arrivals",
                QueueWaitTimeInterval: { FromMinutes: 5, ToMinutes: 9 },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );

    const res = await GET(
      new NextRequest(
        "http://localhost/api/cph-transfer?fromGate=E136&toGate=A6&schengenCrossing=entering"
      )
    );
    const body = (await res.json()) as {
      passportControl: { status: string; minMinutes: number; maxMinutes: number };
      security?: { status: string };
    };
    expect(body.passportControl.status).toBe("live");
    expect(body.passportControl.minMinutes).toBe(5);
    expect(body.passportControl.maxMinutes).toBe(9);
    expect(body.security?.status).toBe("live");
  });

  it("supports wrapped camelCase location payloads with hyphenated IDs and does not cache empty lists", async () => {
    process.env.CPH_API_KEY = "secret_cph_key";
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({}), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            locations: [
              {
                locationIdentifier: "passport-arr-east",
                locationName: "Non-Schengen Arrivals",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            locationName: "Non-Schengen Arrivals",
            updatedDateTime: "2026-12-24T10:00:00.000Z",
            queueCollection: [
              {
                queueName: "EU / EEA",
                queueWaitTimeInterval: { fromMinutes: 1, toMinutes: 3 },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );

    const emptyRes = await GET(
      new NextRequest(
        "http://localhost/api/cph-transfer?fromGate=E136&toGate=A6&schengenCrossing=entering"
      )
    );
    const emptyBody = (await emptyRes.json()) as {
      passportControl: { status: string; error: string };
    };
    expect(emptyBody.passportControl.status).toBe("unavailable");
    expect(emptyBody.passportControl.error).toMatch(/Empty JSON object/i);

    const liveRes = await GET(
      new NextRequest(
        "http://localhost/api/cph-transfer?fromGate=E136&toGate=A6&schengenCrossing=entering"
      )
    );
    const liveBody = (await liveRes.json()) as {
      passportControl: { status: string; minMinutes: number; maxMinutes: number };
    };
    expect(liveBody.passportControl.status).toBe("live");
    expect(liveBody.passportControl.minMinutes).toBe(1);
    expect(liveBody.passportControl.maxMinutes).toBe(3);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
