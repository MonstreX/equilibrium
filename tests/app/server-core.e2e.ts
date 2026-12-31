import { describe, expect, it } from "vitest";
import type { Project, Tab } from "../../src/shared/types";
import { until } from "./harness";
import { CONNECT_MS, ServerWindow } from "./server-window";
import { onServer, SshStand, whyNoStand } from "./ssh-stand";

/** What happens to the core on a server: it fails, it is of another version, or it is reached by two names. */
describe.skipIf(whyNoStand())("the core on a server", async () => {
  if (whyNoStand()) return;
  const server = await ServerWindow.start("server-core");
  const { stand, stage, gone, parted } = server;
  const { page } = stage;
  const path = `${stand.home}/work`;
  onServer(`mkdir ${path}`);
  let project: Project;
  let tab: Tab;

  const machine = async () => (await stage.call("getState")).settings.machines[0]?.id ?? "";
  const stageOf = async (id: string) => (await stage.call("machineStates")).find((one) => one.id === id)?.stage;
  const states = () => stage.call("getTabStates");
  const newCore = (before: string) =>
    until(
      "a new core",
      async () => {
        const pid = onServer(`grep -o '"pid":[0-9]*' ${server.data()}/core.json 2>/dev/null | tr -dc 0-9 || true`);
        return pid !== "" && pid !== before && pid;
      },
      30_000,
    );
  /** The relay of the next connection takes the running core for one of another version. */
  const otherVersion = () =>
    onServer(`for one in ${stand.home}/.equilibrium/app/*; do echo '#' >> $one/resources/shell/ade.bash; done`);

  it("is started again when it was killed, and the user learns why the terminal is a new one", async () => {
    project = await server.addProject(path);
    tab = await server.terminal(project);
    const core = server.corePid();
    // A crash may take what has changed in the last moment, see the timer in `store.ts`.
    const saved = () => onServer(`cat ${server.data()}/state.json 2>/dev/null || true`);
    await until("the saved tab", async () => saved().includes(tab.id));
    const field = await stage.field();
    await field.evaluate((element) => element.setAttribute("data-before", ""));
    onServer(`kill -9 ${core}`);
    await newCore(core);
    await parted.waitFor({ state: "detached", timeout: 40_000 });
    await page.getByRole("alert").getByText(`${SshStand.NAME}: The last run ended with a crash`).waitFor();
    expect((await stage.call("getState")).tabs.map(({ id }) => id)).toContain(tab.id);
    await until("the new shell", async () => (await states())[tab.id] === "idle", 20_000);
    // It counts as idle from its very start. It takes commands when it has a field of its own.
    await page.locator(".terminal-view--current:not([hidden]) .command-field__text:not([data-before])").waitFor();
    await stage.focusTerminal();
    await stage.type("echo again-$((40+2))");
    await until("its answer", async () => (await stage.output(tab)).includes("again-42"));
  }, 90_000);

  it("is looked for at once when this computer has slept, and by its silence at the latest", async () => {
    const wake = () => stage.app.evaluate(({ powerMonitor }) => powerMonitor.emit("resume"));
    // With a connection that is there nothing happens.
    await server.watch();
    await wake();
    await page.waitForTimeout(5000);
    expect(await server.stages()).toEqual([]);
    stand.line.freeze();
    await wake();
    await parted.waitFor({ timeout: 8000 });
    stand.line.cut();
    stand.line.thaw();
    await server.comeBack();
    // Nobody says that the line does not carry anything any more.
    stand.line.freeze();
    const begin = Date.now();
    await parted.waitFor({ timeout: 40_000 });
    expect(Date.now() - begin).toBeLessThan(36_000);
    stand.line.cut();
    stand.line.thaw();
    await server.comeBack();
  }, 120_000);

  it("of another version is not ended while something works in it, and then replaced by itself", async () => {
    const core = server.corePid();
    await stage.focusTerminal();
    await stage.type("sleep 12; echo finished > finished");
    await until("the work", async () => (await states())[tab.id] === "working");
    otherVersion();
    stand.line.cut();
    await gone.getByText("Another version of Equilibrium still works there").waitFor({ timeout: 20_000 });
    await stage.shot("server-busy");
    expect(server.corePid()).toBe(core);
    await newCore(core);
    expect(onServer(`cat ${path}/finished`)).toBe("finished");
    await gone.waitFor({ state: "detached", timeout: 20_000 });
    await until("the shell", async () => (await states())[tab.id] === "idle", 20_000);
  }, 90_000);

  it("of another version ends at once if the user wants it", async () => {
    const core = server.corePid();
    await stage.focusTerminal();
    await stage.type("sleep 500");
    await until("the work", async () => (await states())[tab.id] === "working");
    otherVersion();
    stand.line.cut();
    await gone.getByRole("button", { name: "End them now" }).click({ timeout: 20_000 });
    await newCore(core);
    await gone.waitFor({ state: "detached", timeout: 20_000 });
    expect((await stage.call("getState")).tabs.map(({ id }) => id)).toContain(tab.id);
  }, 90_000);

  it("keeps its place when the same server is added under a second name", async () => {
    const first = await machine();
    await server.openMenu("Add a server…");
    await server.tryAddress(`${SshStand.NAME}-again`);
    await server.dialog.getByText(`This is the same server as “${SshStand.NAME}”.`).waitFor({ timeout: CONNECT_MS });
    // It may still show the connection that the second name has just taken from it.
    const holds = async () => {
      for (let step = 0; step < 20; step++) {
        if ((await stageOf(first)) !== "online") return false;
        await page.waitForTimeout(100);
      }
      return true;
    };
    await until("the first one", holds, 30_000);
    await server.dialog.getByRole("button", { name: "Cancel" }).click();
    await server.dialog.waitFor({ state: "detached" });
    expect((await stage.call("getState")).settings.machines).toHaveLength(1);
    await page.waitForTimeout(2000);
    expect(await stageOf(first)).toBe("online");
    await until("the tab", async () => (await stage.call("getState")).tabs.some(({ id }) => id === tab.id));
  }, 90_000);

  it("does not touch what a newer version has written", async () => {
    const id = await machine();
    await stage.call("stopMachine", id);
    await until("the end", async () => (await stageOf(id)) === "off");
    const file = `${server.data()}/state.json`;
    onServer(`sed -i 's/"format": 1,/"format": 999,/' ${file}`);
    const before = onServer(`cksum < ${file}`);
    await stage.call("connectMachine", id);
    await gone.getByText("A newer version of Equilibrium has worked here").waitFor({ timeout: 20_000 });
    expect(onServer(`cksum < ${file}`)).toBe(before);
    onServer(`sed -i 's/"format": 999,/"format": 1,/' ${file}`);
    await stage.call("connectMachine", id);
    await server.online();
  }, 90_000);

  it("ends with everything in it when the server is removed that way", async () => {
    const pid = server.corePid();
    await page.keyboard.press("Control+Comma");
    const dialog = page.getByRole("dialog", { name: "Settings" });
    await dialog.getByRole("button", { name: "Servers", exact: true }).click();
    await dialog.getByRole("button", { name: `Remove: ${SshStand.NAME}` }).click();
    const asked = page.getByRole("dialog", { name: /Remove the server/ });
    await stage.shot("server-remove");
    await asked.getByRole("button", { name: "End everything there and remove" }).click();
    await until("the list", async () => (await stage.call("getState")).settings.machines.length === 0, 40_000);
    expect(onServer(`kill -0 ${pid} 2>/dev/null && echo runs || echo gone`)).toBe("gone");
    // The files of the user and the state stay.
    expect(onServer(`cat ${path}/finished; ls ${server.data()}/state.json | wc -l`)).toBe("finished\n1");
  }, 60_000);
});
