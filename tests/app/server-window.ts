import { cpSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterAll, expect } from "vitest";
import type { MachineStage } from "../../src/shared/machines";
import type { Project, Tab } from "../../src/shared/types";
import { type Stage, startStage, until } from "./harness";
import { onServer, SshStand } from "./ssh-stand";

/** Node.js for the server, loaded once for all runs. Without it the app loads it as for a user. */
export const NODES = join(import.meta.dirname, "../../test-results/machines");
/** With the installation, on a busy computer. */
export const CONNECT_MS = 60_000;

declare global {
  interface Window {
    stages: MachineStage[];
    steps: string[];
  }
}

/** The app with a server that it does not know yet, and what the user does with servers in the window. */
export class ServerWindow {
  private constructor(
    readonly stand: SshStand,
    readonly stage: Stage,
  ) {}

  static async start(name: string): Promise<ServerWindow> {
    const stand = await SshStand.start();
    // Registered before the app, so it comes after the end of the app.
    afterAll(() => expect(stand.end()).toBe(true));
    process.env.ADE_SSH_CONFIG = stand.config;
    const stage = await startStage(name, (home) => {
      if (existsSync(NODES)) cpSync(NODES, join(dirname(home), "machines"), { recursive: true });
    });
    // Its stand-in on the server only says a word and ends, which is a failure for everybody who looks for conversations.
    await stage.call("updateSettings", { agentsOff: ["opencode"] });
    return new ServerWindow(stand, stage);
  }

  get dialog() {
    return this.stage.page.getByRole("dialog", { name: "Add a server" });
  }
  get question() {
    return this.stage.page.getByRole("dialog", { name: /^Connection to/ });
  }
  get folder() {
    return this.stage.page.getByRole("dialog", { name: /^Folder in/ });
  }
  get gone() {
    return this.stage.page.locator(".machine-gone");
  }
  /** The line above the tabs while the app connects again by itself. */
  get parted() {
    return this.stage.page.locator(".machine-parted");
  }
  async cut(): Promise<void> {
    this.stand.line.isDown = true;
    this.stand.line.cut();
    await this.parted.waitFor();
  }
  async comeBack(): Promise<void> {
    this.stand.line.isDown = false;
    await this.parted.waitFor({ state: "detached", timeout: 40_000 });
  }
  card(name: string) {
    return this.stage.page.locator(".project", { hasText: name });
  }

  async openMenu(entry: string): Promise<void> {
    await this.stage.page.getByRole("button", { name: "Add project", exact: true }).click();
    await this.stage.page.locator(".menu:popover-open").getByRole("button", { name: entry }).click();
  }

  /** Fills the address in and connects. */
  async tryAddress(address: string): Promise<void> {
    await this.dialog.getByLabel("Address").fill(address);
    await this.dialog.getByRole("button", { name: "Connect", exact: true }).click();
  }

  /** Adds the server of the stand and opens a folder of it. */
  async addProject(path: string): Promise<Project> {
    const { machines } = (await this.stage.call("getState")).settings;
    if (machines.length === 0) {
      await this.openMenu("Add a server…");
      await this.tryAddress(SshStand.NAME);
      await this.question.getByRole("button", { name: "Trust it and connect" }).click({ timeout: 20_000 });
    } else await this.openMenu(SshStand.NAME);
    await this.folder.waitFor({ timeout: CONNECT_MS });
    const field = this.folder.getByLabel("Path");
    await until("the home folder there", async () => (await field.inputValue()) === this.stand.home);
    await field.fill(path);
    await this.folder.getByRole("button", { name: "Add this folder" }).click();
    return until("the project", async () => {
      const { projects, activeProjectId } = await this.stage.call("getState");
      return projects.find((one) => one.path === path && one.id === activeProjectId);
    });
  }

  /** Opens the usual terminal of the project that is shown and waits for its prompt. */
  async terminal(project: Project): Promise<Tab> {
    const known = new Set((await this.stage.call("getState")).tabs.map(({ id }) => id));
    await this.stage.plus("Terminal");
    const tab = await until("the terminal", async () => {
      const { tabs } = await this.stage.call("getState");
      return tabs.find(({ id, projectId }) => projectId === project.id && !known.has(id));
    });
    await until("the prompt", async () => /[$#]\s*$/.test(await this.stage.output(tab)), 20_000);
    await this.stage.focusTerminal();
    return tab;
  }

  /** From now on every stage of the connection is written down. */
  async watch(): Promise<void> {
    await this.stage.page.evaluate(() => {
      window.stages = [];
      window.steps = [];
      window.ade.on("machines", ([one]) => {
        if (one && window.stages.at(-1) !== one.stage) window.stages.push(one.stage);
        const step = one?.progress?.step;
        if (step && window.steps.at(-1) !== step) window.steps.push(step);
      });
    });
  }
  stages(): Promise<MachineStage[]> {
    return this.stage.page.evaluate(() => window.stages);
  }

  /** The steps that were told on the way, each once. */
  steps(): Promise<string[]> {
    return this.stage.page.evaluate(() => window.steps);
  }

  online(): Promise<boolean> {
    return until(
      "the connection",
      async () => (await this.stage.call("machineStates")).some(({ stage }) => stage === "online"),
      CONNECT_MS,
    );
  }

  /** The folder with the state of the app on the server. */
  data(): string {
    return onServer(`ls -d ${this.stand.home}/.equilibrium/data-*`);
  }
  corePid(): string {
    return onServer(`grep -o '"pid":[0-9]*' ${this.data()}/core.json | tr -dc 0-9`);
  }
}
