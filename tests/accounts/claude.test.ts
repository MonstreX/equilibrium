import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LimitReader } from "../../src/main/accounts/limits";
import { parseUsage } from "../../src/main/agents/claude/usage";
import { Store } from "../../src/main/store";
import { isOld, usageHint, usageParts } from "../../src/renderer/limits";
import type { Account } from "../../src/shared/types";

const line = (limits: unknown) => JSON.stringify({ type: "assistant", usage_report: { rate_limits: { limits } } });

describe("parseUsage", () => {
  it("finds both limits between other messages", () => {
    const limits = [
      { kind: "session", percent: 70, resets_at: "2026-12-25T02:50:00+00:00" },
      { kind: "weekly_opus", percent: 1, resets_at: null },
      { kind: "weekly_all", percent: 42.4, resets_at: null },
    ];
    expect(parseUsage(`not json\n{"type":"system"}\n${line(limits)}\n{"type":"result"}`)).toEqual({
      fiveHour: { usedPercent: 70, resetsAt: Date.UTC(2026, 11, 25, 2, 50) },
      weekly: { usedPercent: 42.4, resetsAt: null },
    });
  });

  it("returns nothing for an answer without limits", () => {
    expect(parseUsage("")).toBeNull();
    expect(parseUsage(line("none"))).toBeNull();
  });
});

describe("LimitReader", () => {
  const account: Account = { id: "a", provider: "claude", env: "win", name: "A", dir: null };
  let root: string;
  let store: Store;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "ade-unit-"));
    store = new Store(root, () => undefined);
    store.state.accounts.push(account);
  });
  afterEach(() => {
    store.flush();
    rmSync(root, { recursive: true, force: true });
    vi.useRealTimers();
  });

  it("reads at most once in five minutes unless it is forced", async () => {
    vi.useFakeTimers();
    const read = vi.fn(async () => ({ fiveHour: { usedPercent: 5, resetsAt: null } }));
    const limits = new LimitReader(store, read);
    await Promise.all([limits.refresh(["a"]), limits.refresh(["a"], true)]);
    await limits.refresh(["a"]);
    expect(read).toHaveBeenCalledTimes(1);
    expect(store.state.limits.a).toMatchObject({ accountId: "a", fiveHour: { usedPercent: 5 } });
    await limits.refresh(["a"], true);
    expect(read).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(5 * 60_000);
    await limits.refresh(["a"]);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("remembers the last reading after a restart of the app", async () => {
    const read = vi.fn(async () => ({}));
    store.state.limits.a = { accountId: "a", updatedAt: Date.now() - 60_000 };
    await new LimitReader(store, read).refresh(["a"]);
    expect(read).not.toHaveBeenCalled();
    store.state.limits.a.updatedAt = Date.now() - 6 * 60_000;
    await new LimitReader(store, read).refresh(["a"]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("keeps the last numbers when a reading fails", async () => {
    const read = vi.fn(async () => ({ weekly: { usedPercent: 5, resetsAt: null } }));
    const limits = new LimitReader(store, read);
    await limits.refresh(["a"]);
    read.mockRejectedValueOnce(new Error("no answer"));
    await expect(limits.refresh(["a", "unknown"], true)).rejects.toThrow("no answer");
    expect(store.state.limits.a.weekly?.usedPercent).toBe(5);
  });

  it("does not bring back an account that has been removed", async () => {
    const limits = new LimitReader(store, async () => {
      store.state.accounts = [];
      return {};
    });
    await limits.refresh(["a"]);
    expect(store.state.limits).toEqual({});
  });
});

describe("limits on the screen", () => {
  const now = Date.UTC(2026, 11, 25, 12);
  const limits = {
    accountId: "a",
    fiveHour: { usedPercent: 97, resetsAt: now - 1 },
    weekly: { usedPercent: 79.6, resetsAt: now + 1 },
    updatedAt: now,
  };

  it("warns near the limit and starts from zero after the reset", () => {
    expect(usageParts(limits, undefined, now)).toEqual([
      { id: "five-hours", percent: 0, level: "normal" },
      { id: "week", percent: 80, level: "high" },
    ]);
    expect(usageParts(limits, undefined, now - 10)[0]).toMatchObject({ percent: 97, level: "full" });
    expect(usageParts({ accountId: "a", updatedAt: now }, undefined, now)).toEqual([]);
    // The order is always the same, also if something is not known.
    expect(usageParts({ ...limits, fiveHour: undefined }, 12.6, now).map(({ id }) => id)).toEqual(["week", "context"]);
    expect(usageParts(undefined, 12.6, now)).toEqual([{ id: "context", percent: 13, level: "normal" }]);
  });

  it("knows an old reading and explains the numbers", () => {
    expect(isOld(limits, now + 60_000)).toBe(false);
    expect(isOld(limits, now + 16 * 60_000)).toBe(true);
    expect(usageHint("acc2", limits, 12)).toMatch(
      /^Account: acc2\nFive hours: 97%, resets .*\nWeek: 80%, resets .*\nContext: 12%\nLimits as of /,
    );
    expect(usageHint(undefined, undefined, undefined)).toBe("");
  });
});
