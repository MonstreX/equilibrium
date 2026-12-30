import { expect, it } from "vitest";
import type { Tab } from "../../src/shared/types";
import { by, CMD, inLinux, running, SHELL, saying, startStage, until, WAITER, waitFor } from "./harness";

const stage = await startStage("panes");
const { project, linuxProject } = stage;
/** Makes the programs of the test different from any other on the computer. */
const mark = String(Date.now() % 10_000);

const button = (name: string | RegExp) => stage.page.getByRole("button", { name, exact: true });
const views = () => stage.page.locator(".terminal-view:not([hidden])");
const terminals = async () => (await stage.call("getState")).tabs.filter(({ kind }) => kind === "terminal");
const labels = () => stage.page.locator(".tab-bar__tab").count();

async function root() {
  const { tabs, activeTabs, activeProjectId } = await stage.call("getState");
  const tab = tabs.find(({ id }) => id === activeTabs[activeProjectId ?? ""]);
  if (tab?.kind !== "terminal") throw new Error("No terminal is shown");
  return tab;
}

/** The pane the user works in. */
async function current(): Promise<Tab> {
  const { id, activePane = id } = await root();
  return (await terminals()).find((tab) => tab.id === activePane) as Tab;
}

/** Runs a line in the current pane, which shows the text. */
async function run(text: string, shows: string): Promise<void> {
  await (await stage.field()).focus();
  await stage.type(text);
  const tab = await current();
  await until(shows, async () => (await stage.output(tab)).includes(shows));
}

it("splits a terminal; the new pane is a shell in the same folder", async () => {
  const first = await stage.openShell(project, SHELL);
  await stage.showTab(first);
  await run(saying("fir", "st pane"), "first pane");
  await button(/^Split right/).click();
  await until("two panes", async () => (await views().count()) === 2);
  await until("the new pane is the current one", async () => (await current()).id !== first.id);
  await run(by("'here ' + $PWD", 'echo "here $PWD"'), `here ${stage.folder}`);
  await stage.page.keyboard.press("Control+Shift+KeyE");
  await until("three panes", async () => (await views().count()) === 3);
  await run(saying("thi", "rd pane"), "third pane");
  await stage.shot("panes");
  expect(await labels()).toBe(1);
});

it("moves between the panes with the keys and the mouse", async () => {
  const lower = await current();
  await stage.page.keyboard.press("Control+Alt+ArrowUp");
  await until("the upper pane", async () => (await current()).id !== lower.id);
  await stage.page.keyboard.press("Control+Alt+ArrowLeft");
  const { id } = await root();
  await until("the left pane", async () => (await current()).id === id);
  await run(saying("still ", "first"), "still first");
  await views().nth(2).locator(".command-field__text").click();
  await until("the pane that was clicked", async () => (await current()).id === lower.id);
});

it("changes the sizes with the mouse and keeps them", async () => {
  const line = await stage.page.locator(".pane-divider--right").boundingBox();
  if (!line) throw new Error("No line between the panes");
  await stage.page.mouse.move(line.x + 3, line.y + 60);
  await stage.page.mouse.down();
  await stage.page.mouse.move(line.x - 150, line.y + 60, { steps: 4 });
  await stage.page.mouse.up();
  await until("the size is saved", async () => {
    const { panes } = await root();
    return typeof panes === "object" && panes.share < 0.4;
  });
});

it("brings the panes back after a restart", async () => {
  const before = await root();
  const known = (await terminals()).map(({ id }) => id);
  await stage.app.close();
  await stage.start();
  await until("three panes", async () => (await stage.page.locator(".terminal-view:not([hidden])").count()) === 3);
  expect((await root()).panes).toEqual(before.panes);
  expect((await terminals()).map(({ id }) => id)).toEqual(known);
  await run(saying("after ", "restart"), "after restart");
  await stage.shot("panes-again");
});

it("closes one pane, and with the tab all of them", async () => {
  const question = stage.page.getByRole("dialog", { name: /^Close the pane “/ });
  await stage.page.keyboard.press("Control+Shift+KeyW");
  await question.getByText("Its terminal will be ended").waitFor();
  await stage.page.keyboard.press("Escape");
  await question.waitFor({ state: "detached" });
  expect(await terminals()).toHaveLength(3);
  await stage.focusTerminal();
  await stage.page.keyboard.press("Control+Shift+KeyW");
  await question.locator(".button--main").click();
  await until("two panes", async () => (await terminals()).length === 2);
  await run(saying("one ", "less"), "one less");
  await stage.call("closeTab", (await root()).id);
  await until("no terminals", async () => (await terminals()).length === 0);
});

it("saves a command of the project and runs, stops and starts it again", async () => {
  const { page } = stage;
  await page
    .getByRole("button", { name: /^Actions for the project/ })
    .first()
    .click();
  await button("Project commands…").click();
  await page.getByLabel("Command name").fill("Сервер");
  await page.getByLabel("Command line").fill(`echo ready; ${waitFor(`6${mark}`)}`);
  await button("Add").click();
  await page.locator(".command-list__item").waitFor();
  await stage.shot("commands");
  await button("Close").click();
  await button("New tab").click();
  await page.locator(".menu:popover-open").getByRole("button", { name: "Commands of the project" }).hover();
  await button("Сервер").click();
  const pings = () => running(WAITER, `6${mark}`);
  await until("the server runs", async () => pings() === 1);
  await page.getByText("running", { exact: true }).waitFor();
  await stage.shot("command-runs");
  await button("Restart").click();
  await until("a new server", async () => (await page.getByText("running", { exact: true }).count()) === 1);
  await until("only one server", async () => pings() === 1);
  await button("Stop").click();
  await until("no server", async () => pings() === 0);
  await button("Run").waitFor();
  await stage.shot("command-stopped");
});

it("shows that a command in cmd runs and does not start it twice", async () => {
  const command = { id: "cmd-command", name: "Старый", command: waitFor(`9${mark}`), shell: CMD };
  const { commands } = (await stage.call("getState")).projects.find(({ id }) => id === project.id) ?? project;
  await stage.call("updateProject", project.id, { commands: [...commands, command] });
  const tab = await stage.call("openCommand", project.id, command.id);
  await button("Stop").waitFor();
  await until("the program runs", async () => running(WAITER, `9${mark}`) === 1);
  await stage.call("openCommand", project.id, command.id);
  expect(running(WAITER, `9${mark}`)).toBe(1);
  await button("Stop").click();
  await until("no program", async () => running(WAITER, `9${mark}`) === 0);
  await stage.call("closeTab", tab.id);
  await button("Run").waitFor();
});

it("does not start a command by itself after a restart", async () => {
  await button("Run").click();
  await until("the server runs", async () => running(WAITER, `6${mark}`) === 1);
  await stage.app.close();
  expect(running(WAITER, `6${mark}`)).toBe(0);
  await stage.start();
  await button("Run").waitFor();
  await stage.page.waitForTimeout(2500);
  expect(running(WAITER, `6${mark}`)).toBe(0);
});

it("stops a command in WSL with everything it has started", async () => {
  const line = `(setsid sleep 7${mark} &); sleep 8${mark}`;
  const command = { id: "wsl-command", name: "Linux", command: line, shell: linuxProject.env };
  const sleeping = () => inLinux(`pgrep -fc "[s]leep [78]${mark}" || true`);
  await stage.call("updateProject", linuxProject.id, { commands: [command] });
  await stage.call("openCommand", linuxProject.id, command.id);
  await until("both run", async () => sleeping() === "2");
  await button("Stop").click();
  await until("none runs", async () => sleeping() === "0");
});

it("shows no problems", () => {
  expect(stage.problems).toEqual([]);
});
