import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, it } from "vitest";
import { Jobs } from "../../src/main/env/windows-jobs";
import { openTerminalTab } from "../../src/main/ipc/tabs";
import { Store } from "../../src/main/store";
import { Terminals } from "../../src/main/terminal/terminals";
import { until } from "./harness";

const root = mkdtempSync(join(tmpdir(), "ade-test-"));
const scripts = resolve(import.meta.dirname, "../../resources/shell");
const jobs = new Jobs(join(scripts, "jobs.ps1"));
afterAll(() => {
  jobs.dispose();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
});

// The history of the user's shells must stay as it is.
process.env.HISTFILE = "/dev/null";

/** Each terminal has a thread of its own that reads the output. */
let readers = 0;
process.on("worker", (worker) => {
  readers++;
  worker.once("exit", () => readers--);
});

// Real shells without the app: nobody can look into the core from outside.
it("leaves no threads after closed terminals", async () => {
  const store = new Store(join(root, "data"), () => undefined);
  store.state.projects.push({
    ...{ id: "p", name: "p", path: root, env: "win", color: "#000000", provider: "claude" },
    ...{ accounts: {}, commands: [], allowedSites: [] },
  });
  const nothing = () => undefined;
  const terminals = new Terminals(store, { scripts, run: join(root, "run") }, jobs, {
    ...{ data: nothing, reset: nothing, exit: nothing, state: nothing, moved: nothing },
    ...{ agent: nothing, conversation: nothing, interrupted: nothing, firstCommand: async () => undefined },
  });
  const [first, second, third] = ["cmd", "powershell", "gitbash"].map((shell) =>
    openTerminalTab(store, "p", shell, shell),
  );
  const size = { cols: 80, rows: 25 };
  for (const { id } of [first, second, third]) await terminals.attach(id, size);
  const printed = async (id: string) => (await terminals.attach(id, size)).data.includes("133;B");
  for (const { id } of [first, second, third]) await until("the prompt", () => printed(id), 15_000);
  assert.equal(readers, 3);
  terminals.write(first.id, "exit\r");
  await terminals.restart(second.id);
  await terminals.close(third.id);
  await until("only the thread of the new shell is left", async () => readers === 1);
  await terminals.stopAll();
  await until("no thread is left", async () => readers === 0);
});
