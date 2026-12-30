import { beforeEach, expect, it, vi } from "vitest";
import type { Account } from "../../src/shared/types";

const invoke = vi.hoisted(() => {
  const invoke = vi.fn(async (..._args: unknown[]): Promise<unknown> => undefined);
  vi.stubGlobal("window", {
    ...{ ade: { invoke, on: () => undefined }, matchMedia: () => ({ matches: true }) },
    ...{ setTimeout: () => 1, clearTimeout: () => undefined },
  });
  return invoke;
});

import { renewNow } from "../../src/renderer/agent-checks";

const place = (id: string, env: Account["env"]) => {
  const account: Account = { id, name: id, provider: "claude", env, dir: null };
  return { env, worker: { provider: account.provider, account } };
};
const called = (method: string) => invoke.mock.calls.filter(([name]) => name === method).map(([, ...rest]) => rest);

beforeEach(() => {
  invoke.mockReset();
});

it("reads the limits anew when the user asks for it, but only of accounts that work", async () => {
  const states: Record<string, string> = { main: "ready", out: "loggedOut", far: "asleep" };
  invoke.mockImplementation(async (method, ...args) =>
    method === "checkAgent" ? { state: states[args[2] as string] } : undefined,
  );
  const places = [place("main", "win"), place("out", "win"), place("far", "wsl:Asleep")];
  await renewNow(places);
  expect(called("refreshLimits")).toEqual([[["main"], true]]);
  // Asked at once again, it does not trust the answers it has got a moment ago.
  await renewNow(places);
  expect(called("checkAgent")).toHaveLength(6);
  expect(called("refreshLimits")).toHaveLength(2);
});

it("reads no limits if no account works", async () => {
  invoke.mockResolvedValue({ state: "asleep" });
  await renewNow([place("far", "wsl:Asleep")]);
  expect(called("refreshLimits")).toEqual([]);
});
