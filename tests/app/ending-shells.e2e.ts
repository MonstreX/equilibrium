import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import electron from "electron";
import { it } from "vitest";

/** With node-pty 1.1 the process crashed after three to seven rounds, and with it all terminals and agents. */
it("survives shells that end at the same moment", async () => {
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: "1" };
  const script = join(import.meta.dirname, "ending-shells.cjs");
  const program = spawn(electron as unknown as string, [script, "15", "8"], {
    env,
    stdio: "ignore",
    windowsHide: true,
  });
  assert.deepEqual(await once(program, "exit"), [0, null]);
}, 240_000);
