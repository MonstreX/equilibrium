import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { LimitReader } from "../../src/main/accounts/limits";
import { Store } from "../../src/main/store";
import type { Account } from "../../src/shared/types";

it("keeps the limit an agent has not named, and does not read again what is fresh", async () => {
  const root = mkdtempSync(join(tmpdir(), "ade-limits-"));
  const store = new Store(root, () => undefined);
  const account: Account = { id: "a", provider: "claude", env: "win", name: "a", dir: null };
  store.state.accounts.push(account);
  const weekly = { usedPercent: 85, resetsAt: 4 };
  const read = vi.fn(async () => ({ fiveHour: { usedPercent: 1, resetsAt: 3 }, weekly }));
  const limits = new LimitReader(store, read);
  await limits.refresh(["a"]);
  limits.accept(account, { fiveHour: { usedPercent: 100, resetsAt: 3 }, weekly: undefined });
  expect(store.state.limits.a).toMatchObject({ fiveHour: { usedPercent: 100, resetsAt: 3 }, weekly });
  await limits.refresh(["a"]);
  expect(read).toHaveBeenCalledTimes(1);
  store.flush();
  rmSync(root, { recursive: true, force: true });
});
