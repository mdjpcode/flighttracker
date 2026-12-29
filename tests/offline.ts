import { afterEach, expect } from "vitest";

// Record attempts even if a provider catches the network error.
const unexpected: string[] = [];
globalThis.fetch = async (request) => {
  const url = request instanceof Request ? request.url : String(request);
  unexpected.push(new URL(url, "http://localhost").hostname);
  throw new Error("Unmocked fetch during test");
};

afterEach(() => {
  expect(unexpected.splice(0), "Unmocked network requests").toEqual([]);
});
