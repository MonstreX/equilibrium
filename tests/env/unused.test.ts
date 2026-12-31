import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { removeLeftovers, removeUnused } from "../../src/main/env/unused";

let parent: string;
beforeEach(() => {
  parent = mkdtempSync(join(tmpdir(), "ade-unused-"));
});
afterEach(() => rmSync(parent, { recursive: true, force: true }));

/** What runs is read from `/proc`. */
describe.runIf(process.platform === "linux")("older builds", () => {
  it("go when nothing runs from them any more", async () => {
    for (const name of ["old", "busy", "now"]) mkdirSync(join(parent, name));
    const script = join(parent, "busy", "core.js");
    writeFileSync(script, 'console.log("up"); setInterval(() => {}, 1000);');
    const child = spawn(process.execPath, [script]);
    try {
      await once(child.stdout, "data");
      await removeUnused(parent, "now");
      expect(readdirSync(parent).sort()).toEqual(["busy", "now"]);
    } finally {
      child.kill();
    }
    await once(child, "exit");
    await removeUnused(parent, "now");
    expect(readdirSync(parent)).toEqual(["now"]);
  });
});

it("takes away what a broken installation has left, but not one that is still going on", async () => {
  for (const name of ["new.before", "new.now", "app"]) mkdirSync(join(parent, name));
  const before = Date.now() / 1000 - 2 * 24 * 60 * 60;
  for (const name of ["new.before", "app"]) utimesSync(join(parent, name), before, before);
  await removeLeftovers(parent, "new.");
  expect(readdirSync(parent).sort()).toEqual(["app", "new.now"]);
  expect(existsSync(parent)).toBe(true);
});
