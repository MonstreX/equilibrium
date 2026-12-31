import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, delimiter, join, resolve } from "node:path";
import { _electron, type ElectronApplication, type Locator, type Page } from "playwright-core";
import { afterAll, afterEach } from "vitest";
import { host } from "../../src/main/env/host";
import { windowsToWsl } from "../../src/main/env/paths";
import type { EnvId, Project, Tab } from "../../src/shared/types";
import { overlaps } from "./overlaps";
import { AGENTS_DIR } from "./setup";

const ROOT = resolve(import.meta.dirname, "../..");
/** The app under test; `ADE_TEST_APP=dist\Equilibrium\resources\app` tries out the files of the package instead. */
const APP = resolve(ROOT, process.env.ADE_TEST_APP ?? ".");
const SHOTS = join(ROOT, "test-results");
export const DISTRO = process.env.ADE_TEST_DISTRO ?? "Ubuntu";
export const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

declare global {
  interface Window {
    printed: Record<string, string>;
  }
}

/** The tests run on Windows with a system of WSL beside it, or on Linux alone. */
export const isLinux = host.env === "linux";
/** What a test needs in Windows and in Linux in different ways, such as the words of a shell. */
export const by = <T>(windows: T, linux: T): T => (isLinux ? linux : windows);
/** Where the second project of a stage is. */
export const LINUX: EnvId = by<EnvId>(`wsl:${DISTRO}`, "linux");

export function inLinux(script: string): string {
  const [file, args] = by<[string, string[]]>(["wsl.exe", ["-d", DISTRO, "--exec", "sh"]], ["sh", []]);
  return execFileSync(file, [...args, "-c", script], { encoding: "utf8" }).trim();
}

/** The shells for tests that are not about a certain one: that of the user in Linux is usually bash. */
export const SHELL = by("powershell", "linux");
export const CMD = by("cmd", "linux");
/** Prints both parts as one word for `SHELL`; the command itself does not contain it. */
export const saying = (first: string, second: string): string =>
  by(`'${first}' + '${second}'`, `echo '${first}''${second}'`);
/** A path of this computer for `inLinux`. */
export const pathInLinux = (path: string): string => (isLinux ? path : windowsToWsl(path));

/** A program that runs so many seconds, and its name among the processes. */
export const waitFor = (seconds: string): string => by(`ping -n ${seconds} 127.0.0.1`, `sleep ${seconds}`);
export const WAITER = by("PING.EXE", "sleep");
/** The name of the stand-in for Claude Code among the processes. */
export const AGENT = by("claude.exe", "claude");

/** Gives a running shell the prompt it would have from the files of a user with the marks that Windows Terminal recommends. */
export function ownPrompt(isPowershell: boolean): string {
  return isPowershell
    ? '$global:__ade.Prompt = { $e = [char]27; $b = [char]7; "$e]133;D$b$e]133;A$($b)mine> $e]133;B$b" }'
    : "PS1='top\\n\\[\\e]133;D\\a\\e]133;A\\a\\]mine> \\[\\e]133;B\\a\\]'";
}

function commandLines(): string[][] {
  return readdirSync("/proc").flatMap((id) => {
    try {
      return /^\d+$/.test(id) ? [readFileSync(`/proc/${id}/cmdline`, "utf8").split("\0")] : [];
    } catch {
      // It has ended meanwhile.
      return [];
    }
  });
}

/** Number of processes of this computer with this name and a command line that matches the pattern. */
export function running(name: string, pattern: string): number {
  if (isLinux) {
    // A script has the name of its file, not that of Node.
    const nameOf = ([program = "", script = ""]: string[]) => basename(basename(program) === "node" ? script : program);
    return commandLines().filter((line) => nameOf(line) === name && new RegExp(pattern).test(line.join(" "))).length;
  }
  const script = `@(Get-CimInstance Win32_Process -Filter "Name='${name}'" | ? CommandLine -match '${pattern}').Count`;
  return Number(execFileSync("powershell.exe", ["-NoProfile", "-Command", script]).toString().trim());
}

export async function until<T>(what: string, probe: () => Promise<T>, timeout = 10_000): Promise<NonNullable<T>> {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await probe();
    if (value) return value as NonNullable<T>;
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error(`Timed out: ${what}`);
}

/**
 * PATH without the user's own Codex and OpenCode: the tests have only the Codex that `installCodex` has put into their
 * folder.
 */
function pathFor(dataDir: string): string {
  const names = ["codex", "opencode"].flatMap((name) => [name, `${name}.exe`, `${name}.cmd`, `${name}.ps1`]);
  const own = (folder: string) => names.some((name) => existsSync(join(folder, name)));
  const rest = (process.env.PATH ?? "").split(delimiter).filter((folder) => folder && !own(folder));
  return [AGENTS_DIR, join(dataDir, "codex"), ...rest].join(delimiter);
}

async function launch(
  dataDir: string,
  home: string,
  wslHome: string,
): Promise<{ app: ElectronApplication; page: Page }> {
  // The history of the user's shells must stay as it is.
  const appData = join(dataDir, "appdata");
  const path = pathFor(dataDir);
  // The files of the system set PATH anew for every shell, and the user's own agents may be on that one.
  if (isLinux) writeFileSync(join(home, ".profile"), `PATH='${path}'\n`);
  mkdirSync(appData, { recursive: true });
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) if (value !== undefined) env[key] = value;
  const app = await _electron.launch({
    // A site that is not local for the app but needs no network.
    args: [
      // Then the terminal is drawn in the same way on every computer with Linux, and each has a camera.
      ...by([], ["--disable-gpu", "--use-fake-device-for-media-stream"]),
      ...["-r", join(import.meta.dirname, "out-of-sight.cjs"), APP, "--host-resolver-rules=MAP *.test 127.0.0.1"],
    ],
    env: {
      ...env,
      ADE_DATA_DIR: dataDir,
      // Nobody answers there: a test that needs newer versions has a server of its own.
      ADE_UPDATE_SOURCE: process.env.ADE_UPDATE_SOURCE ?? "http://127.0.0.1:9/",
      APPDATA: appData,
      // The user's profiles are out of reach: the home folders are empty, and the first `claude` is a stand-in.
      USERPROFILE: home,
      HOME: home,
      ADE_WSL_HOME: wslHome,
      PATH: path,
      HISTFILE: "/dev/null",
      WSLENV: "HISTFILE",
    },
  });
  const page = await app.firstWindow();
  await page.waitForSelector(".workspace");
  return { app, page };
}

/** One running app with its own state folder, a project on this computer and one in Linux: on Windows that is in WSL. */
export class Stage {
  app!: ElectronApplication;
  page!: Page;
  project!: Project;
  linuxProject!: Project;
  /** Messages of the page that mean a defect. */
  readonly problems: string[] = [];
  readonly folder: string;
  readonly linuxFolder: string;
  /** Home folder that the agents in Linux have. */
  readonly linuxHome: string;
  readonly runDir: string;
  /** Home folder of the app under test. */
  readonly home: string;
  readonly dataDir = mkdtempSync(join(tmpdir(), "ade-test-"));
  private readonly projectDir = mkdtempSync(join(tmpdir(), "ade-test-"));

  constructor(private readonly name: string) {
    this.folder = join(this.projectDir, "мой проект");
    mkdirSync(this.folder);
    this.runDir = join(this.dataDir, "run");
    this.home = join(this.dataDir, "home");
    // Without this folder PowerShell puts its cache into the current one.
    mkdirSync(join(this.home, "AppData", "Local"), { recursive: true });
    writeFileSync(join(this.folder, "favicon.png"), Buffer.from(PNG, "base64"));
    mkdirSync(SHOTS, { recursive: true });
    this.linuxFolder = inLinux("mktemp -d /tmp/ade-test-XXXXXX");
    this.linuxHome = by(`${this.linuxFolder}-home`, this.home);
    if (isLinux) return;
    const stand = windowsToWsl(join(import.meta.dirname, "fake-claude.sh"));
    const agent = `${this.linuxHome}/bin/claude`;
    inLinux(`mkdir -p ${this.linuxHome}/bin && tr -d '\\r' < '${stand}' > ${agent} && chmod +x ${agent}`);
    inLinux(`cp '${windowsToWsl(join(import.meta.dirname, "fake-chat.mjs"))}' ${this.linuxHome}/bin/`);
  }

  async start(): Promise<void> {
    Object.assign(this, await launch(this.dataDir, this.home, by(this.linuxHome, "/nonexistent")));
    this.page.on("pageerror", (error) => this.problems.push(error.message));
    this.page.on("console", (message) => {
      if (message.type() === "error") this.problems.push(message.text());
    });
    await this.record();
  }

  /** The process with the terminals and agents, see ADR-0003. Fails if there is none. */
  async corePid(): Promise<number> {
    return JSON.parse(await readFile(join(this.dataDir, "core.json"), "utf8")).pid;
  }

  /** Ends everything at once, as a failure of the power does. */
  async kill(): Promise<void> {
    const core = await this.corePid();
    await this.killApp();
    process.kill(core, "SIGKILL");
  }

  /** Ends only the process with the window as a failure does. */
  async killApp(): Promise<void> {
    const app = this.app.process();
    // Not `close`: the core holds the other end of the output of the app as long as it lives.
    const ended = new Promise<void>((done) => app.once("exit", () => done()));
    process.kill(await this.app.evaluate(() => process.pid), "SIGKILL");
    await ended;
  }

  async addProjects(): Promise<void> {
    this.project = await this.call("addProject", { env: host.env, path: this.folder });
    this.linuxProject = await this.call("addProject", { env: LINUX, path: this.linuxFolder });
  }

  /** Calls the main process the way the interface does. */
  call: Window["ade"]["invoke"] = (method, ...args) =>
    this.page.evaluate(
      ([name, values]) => (window.ade.invoke as (...call: unknown[]) => Promise<never>)(name, ...values),
      [method, args] as [string, unknown[]],
    );

  private picture(name: string): Promise<Buffer> {
    return this.page.screenshot({ path: join(SHOTS, `${name}.png`) });
  }

  /** A picture to look at. Words and controls that lie on each other are found without looking. */
  async shot(name: string): Promise<Buffer> {
    const picture = await this.picture(name);
    const found = await overlaps(this.page);
    if (found.length > 0) throw new Error(`In ${name}.png one lies on the other: ${found.join("; ")}`);
    return picture;
  }

  failed(): Promise<Buffer> {
    return this.picture(`failure-${this.name}`);
  }

  /** Collects the output of all terminals; the screen itself is drawn on a canvas and cannot be read. */
  record(): Promise<void> {
    return this.page.evaluate(() => {
      const collected: Record<string, string> = {};
      window.printed = collected;
      window.ade.on("termData", ({ tabId, data }) => {
        collected[tabId] = (collected[tabId] ?? "") + data;
      });
    });
  }

  /** What a terminal has printed since `record`, without control sequences. */
  async output(tab: Tab): Promise<string> {
    const raw = await this.page.evaluate((id) => window.printed[id] ?? "", tab.id);
    const esc = String.fromCharCode(27);
    const bel = String.fromCharCode(7);
    return (
      raw
        .replace(new RegExp(`${esc}\\][^${bel}${esc}]*(${bel}|${esc}\\\\)`, "g"), "")
        .replace(new RegExp(`${esc}\\[[0-9;?]*[ -/]*[@-~]`, "g"), "")
        // A return to the start of an empty line shows nothing.
        .replace(/\n\r+(?!\n)/g, "\n")
    );
  }

  async type(text: string): Promise<void> {
    await this.page.keyboard.type(text);
    await this.page.keyboard.press("Enter");
  }

  async tabState(tab: Tab): Promise<string | undefined> {
    return (await this.call("getTabStates"))[tab.id];
  }

  async openShell(project: Project, shell: string): Promise<Tab> {
    const tab = await this.call("openTerminal", project.id, { shell });
    await until(`${shell} prints its prompt`, async () => /[>$#]\s*$/.test(await this.output(tab)), 15_000);
    return tab;
  }

  async showTab(tab: Tab): Promise<void> {
    await this.call("setActiveTab", tab.projectId, tab.id);
    await this.focusTerminal();
  }

  /** Opens the menu "+" and chooses in it; a project without tabs has buttons with the same words. */
  async plus(name: string): Promise<void> {
    await this.page.getByRole("button", { name: "New tab", exact: true }).click();
    await this.page.locator(".menu:popover-open").getByRole("button", { name, exact: true }).click();
  }

  /** The window in which a session begins or goes on. */
  async sessions(page: "New" | "Resume"): Promise<Locator> {
    await this.plus("Session with an agent…");
    const dialog = this.page.getByRole("dialog", { name: "Session" });
    if (page === "Resume") await dialog.getByRole("button", { name: page, exact: true }).click();
    return dialog;
  }

  /** Begins a session as the user does, and waits for its tab. */
  async newSession(agent: string, view: "Chat" | "Terminal" = "Chat", account = ""): Promise<Tab> {
    const known = new Set((await this.call("getState")).tabs.map(({ id }) => id));
    const dialog = await this.sessions("New");
    const row = dialog.locator(".worker", { hasText: agent }).filter({ hasText: account }).first();
    await row.getByRole("radio").check();
    await dialog.getByRole("radio", { name: view, exact: true }).check();
    await dialog.getByRole("button", { name: "Open", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    return until(`the session of ${agent}`, async () => {
      const { tabs, activeTabs } = await this.call("getState");
      return tabs.find(({ id, projectId }) => !known.has(id) && activeTabs[projectId] === id);
    });
  }

  /** Opens the choice of the account and the model below the input field of a chat. */
  async chooser(): Promise<Locator> {
    await this.page.getByRole("button", { name: /^Agent, account and model/ }).click();
    const list = this.page.locator(".chooser:popover-open");
    await list.waitFor();
    return list;
  }

  /** Chooses in it and closes it: `part` is "Model" or "Effort". */
  async choose(part: string, name: string | RegExp): Promise<void> {
    const list = await this.chooser();
    await list.getByRole("group", { name: part }).getByRole("button", { name }).click();
    await this.page.keyboard.press("Escape");
    await list.waitFor({ state: "detached" });
  }

  /** The input field if the shell waits for a command, otherwise the program in the terminal. */
  async focusTerminal(): Promise<void> {
    const view = this.page.locator(".terminal-view--current:not([hidden])");
    await view.waitFor();
    await view.evaluate((element) => {
      const field = element.querySelector<HTMLElement>(".command-field__text");
      (field ?? element.querySelector<HTMLElement>(".xterm-helper-textarea"))?.focus();
    });
  }

  /** The input field of the terminal the user works in, once the shell waits for a command. */
  async field(): Promise<Locator> {
    const field = this.page.locator(".terminal-view--current:not([hidden]) .command-field__text");
    await field.waitFor();
    return field;
  }

  cleanUp(): void {
    inLinux(`rm -rf ${this.linuxFolder} ${this.linuxFolder}-home`);
    for (const folder of [this.projectDir, this.dataDir]) {
      rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    }
  }
}

/** Starts the app for one test file and removes everything it left behind at the end. */
export async function startStage(name: string, prepare?: (home: string) => void): Promise<Stage> {
  const stage = new Stage(name);
  prepare?.(stage.home);
  afterEach(async ({ task }) => {
    if (task.result?.state === "fail") await stage.failed();
  });
  afterAll(async () => {
    await stage.app.close();
    // After an ordinary end there is none, but a test may have failed in the middle.
    await stage
      .corePid()
      .then((core) => process.kill(core, "SIGKILL"))
      .catch(() => undefined);
    stage.cleanUp();
  });
  await stage.start();
  await stage.addProjects();
  return stage;
}
