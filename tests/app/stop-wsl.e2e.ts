import assert from "node:assert/strict";
import { it } from "vitest";
import type { TabProcesses as Jobs } from "../../src/main/env/host";
import { processesOfTab } from "../../src/main/env/tab-processes";
import { inLinux, LINUX, startStage, until } from "./harness";

const stage = await startStage("stop-wsl");
const { project } = stage;
/** Makes the test's processes different from any other on the computer. */
const mark = String(Date.now() % 100_000);
// The brackets keep the pattern from finding the command line of the search itself.
const sleeping = () => inLinux(`pgrep -fc "[s]leep [6-9]${mark}" || true`);

it("closing a tab ends its processes in WSL, also detached ones", async () => {
  const tab = await stage.openShell(project, LINUX);
  await stage.type(`(setsid sleep 7${mark} &) ; sleep 8${mark}`);
  await until("both run", async () => sleeping() === "2");
  await stage.call("closeTab", tab.id);
  assert.equal(sleeping(), "0");
});

it("knows which processes in WSL belong to a tab", async () => {
  const tab = await stage.openShell(project, LINUX);
  await stage.type(`sleep 8${mark}`);
  const pid = Number(await until("sleep runs", async () => inLinux(`pgrep -f "[s]leep 8${mark}" || true`)));
  // The helper of Windows has no part in it.
  const find = (id: string) => processesOfTab({} as Jobs, LINUX, id, [1, pid]);
  assert.deepEqual(await find(tab.id), [`${pid}:${inLinux(`cut -d' ' -f22 /proc/${pid}/stat`)}`]);
  assert.deepEqual(await find("another"), []);
  await stage.call("closeTab", tab.id);
});

it("closing a tab ends programs left by a shell that has exited", async () => {
  const tab = await stage.openShell(project, LINUX);
  await stage.type(`(setsid sleep 6${mark} &) ; exit`);
  await until("the shell has ended", async () => (await stage.tabState(tab)) === "exited");
  assert.equal(sleeping(), "1");
  await stage.call("closeTab", tab.id);
  assert.equal(sleeping(), "0");
});

it("switching tabs ends nothing, quitting the app ends everything", async () => {
  await stage.openShell(project, LINUX);
  await stage.type(`sleep 9${mark}`);
  await until("sleep runs", async () => sleeping() === "1");
  await stage.openShell(stage.linuxProject, "powershell");
  assert.equal(sleeping(), "1");
  await stage.app.close();
  assert.equal(sleeping(), "0");
  await stage.start();
});
