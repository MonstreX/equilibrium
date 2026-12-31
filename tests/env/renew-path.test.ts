import { afterEach, expect, it, vi } from "vitest";
import { renewPath } from "../../src/main/env/renew-path";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it("finds what was installed after the start, and asks the shell once for several who look", async () => {
  vi.useFakeTimers();
  vi.stubEnv("PATH", "/bin");
  vi.stubEnv("ADE_FROM_LOGIN", "before");
  const ask = vi.fn(async (): Promise<Record<string, string>> => ({ PATH: "/new:/bin", ADE_FROM_LOGIN: "after" }));
  await Promise.all([renewPath(ask), renewPath(ask)]);
  expect(ask).toHaveBeenCalledOnce();
  expect([process.env.PATH, process.env.ADE_FROM_LOGIN]).toEqual(["/new:/bin", "before"]);
  vi.advanceTimersByTime(5000);
  // A shell that says nothing in time takes nothing away.
  await renewPath(ask.mockResolvedValue({}));
  expect(ask).toHaveBeenCalledTimes(2);
  expect(process.env.PATH).toBe("/new:/bin");
});
