import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
import { DISTRO, inLinux, running, startStage, until, WAITER, waitFor } from "./harness";

const stage = await startStage("stop-windows");
const { project } = stage;
/** Makes the test's processes different from any other on the computer. */
const mark = String(Date.now() % 100_000);

it.each([
  ["cmd", "a child in the background", "start /b ping -n 1NN 127.0.0.1 > nul", WAITER],
  ["cmd", "a child whose parent has exited", "cmd /c start /min ping -n 2NN 127.0.0.1", WAITER],
])("closing %s ends %s", async (shell, _, command, program) => {
  const tab = await stage.openShell(project, shell);
  await stage.type(command.replace("NN", mark));
  const pattern = `[1-4]${mark}`;
  await until("the program runs", async () => running(program, pattern) === 1);
  await stage.call("closeTab", tab.id);
  assert.equal(running(program, pattern), 0);
});

it("closing a tab ends programs left by a shell that has exited", async () => {
  const tab = await stage.openShell(project, "cmd");
  await stage.type(`start /min ping -n 5${mark} 127.0.0.1`);
  await until("the program runs", async () => running(WAITER, `5${mark}`) === 1);
  await stage.showTab(tab);
  await stage.type("exit");
  await until("the shell has ended", async () => (await stage.tabState(tab)) === "exited");
  await stage.call("closeTab", tab.id);
  assert.equal(running(WAITER, `5${mark}`), 0);
});

it.each(["exit", "close"])("leaves no console host in memory after %s", async (end) => {
  const core = await stage.corePid();
  const consoles = () => {
    const script = `@(Get-CimInstance Win32_Process -Filter 'ParentProcessId=${core}' | ? Name -match 'conhost|OpenConsole').Count`;
    return Number(execFileSync("powershell.exe", ["-NoProfile", "-Command", script]).toString().trim());
  };
  const before = consoles();
  const tab = await stage.openShell(project, "cmd");
  assert.equal(consoles(), before + 1);
  if (end === "exit") await stage.type("exit");
  else await stage.call("closeTab", tab.id);
  await until("the console host ends", async () => consoles() === before);
});

it.each([
  ["cmd", `start /b ${waitFor(`6${mark}`)} > nul`],
  ["gitbash", `${waitFor(`6${mark}`)} > /dev/null &`],
])("%s shows its end although a program still runs in its console", async (shell, command) => {
  const tab = await stage.openShell(project, shell);
  await stage.type(command);
  await until("the program runs", async () => running(WAITER, `6${mark}`) === 1);
  await stage.type("exit");
  await until("the shell has ended", async () => (await stage.tabState(tab)) === "exited");
  await stage.page.locator(".terminal-view:not([hidden])").getByText("The process has ended.").waitFor();
  assert.equal(running(WAITER, `6${mark}`), 1);
  await stage.call("closeTab", tab.id);
  assert.equal(running(WAITER, `6${mark}`), 0);
});

it("closing a Windows tab ends what it has started in WSL", async () => {
  const tab = await stage.openShell(project, "powershell");
  await stage.type(`wsl -d ${DISTRO} --exec sh -c "setsid sleep 6${mark} & sleep 1"`);
  const sleeping = () => inLinux(`pgrep -fc "[s]leep 6${mark}$" || true`);
  await until("the program runs", async () => sleeping() !== "0");
  await until("the shell is idle", async () => (await stage.tabState(tab)) === "idle");
  await stage.call("closeTab", tab.id);
  expect(sleeping()).toBe("0");
});
