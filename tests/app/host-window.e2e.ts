import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { _electron, type ElectronApplication, type Page } from "playwright-core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { host } from "../../src/main/env/host";
import type { TerminalTab } from "../../src/shared/types";
import { until } from "./harness";
import { AGENTS_DIR } from "./setup";

/**
 * The built app with its window, on the computer it runs on: what has to work both in Windows and in Linux (stage 9b).
 * Only what the window offers differs between them.
 */
const ROOT = resolve(import.meta.dirname, "../..");
const isLinux = host.env === "linux";
const root = realpathSync(mkdtempSync(join(tmpdir(), "ade-window-")));
const [dataDir, home, folder] = ["data", "home", "мой проект"].map((name) => join(root, name));
const problems: string[] = [];
let app: ElectronApplication;
let page: Page;

async function start(): Promise<void> {
  const own = { HOME: home, USERPROFILE: home, APPDATA: join(root, "appdata"), HISTFILE: "/dev/null" };
  const env = {
    ...process.env,
    ...own,
    ADE_DATA_DIR: dataDir,
    ADE_WSL_HOME: "/nonexistent",
    ADE_UPDATE_SOURCE: "http://127.0.0.1:9/",
  } as Record<string, string>;
  env.PATH = [AGENTS_DIR, process.env.PATH].join(delimiter);
  // The terminal is then drawn in the same way on every computer with Linux.
  const card = isLinux ? ["--disable-gpu"] : [];
  const args = [...card, "-r", join(import.meta.dirname, "out-of-sight.cjs"), ROOT];
  app = await _electron.launch({ args, env });
  page = await app.firstWindow();
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  await page.waitForSelector(".workspace");
}

const call: Window["ade"]["invoke"] = (method, ...args) =>
  page.evaluate(([name, values]) => (window.ade.invoke as (...call: unknown[]) => Promise<never>)(name, ...values), [
    method,
    args,
  ] as [string, unknown[]]);
const shot = (name: string) => page.screenshot({ path: join(ROOT, "test-results", `window-${host.env}-${name}.png`) });
const button = (name: string) => page.getByRole("button", { name, exact: true });
const shown = async (id: string) => (await call("termAttach", id, { cols: 100, rows: 30 })).data;

beforeAll(async () => {
  for (const made of [join(home, "AppData", "Local"), folder]) mkdirSync(made, { recursive: true });
  // As nvm does it: only a login shell knows this folder.
  mkdirSync(join(home, "tools"));
  writeFileSync(join(home, "tools", "only-at-login"), "#!/bin/sh\necho found\n", { mode: 0o755 });
  // The files of the system may set PATH anew, so the agent, too, is where a user has it: in the own file.
  writeFileSync(join(home, ".profile"), `PATH="${AGENTS_DIR}:$HOME/tools:$PATH"\n`);
  mkdirSync(join(home, ".claude"));
  writeFileSync(join(home, ".claude", ".credentials.json"), "{}");
  writeFileSync(join(folder, "a.txt"), "hello\n");
  execFileSync("git", ["init", "-q", folder]);
  await start();
});

afterAll(async () => {
  await app.close();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
});

it("shows its window and offers only what is on this computer", async () => {
  expect(await page.evaluate(() => window.ade.host)).toBe(host.env);
  const { path } = await call("addProject", { env: host.env, path: folder });
  expect(path).toBe(folder);
  await page.locator(".project", { hasText: "мой проект" }).waitFor();
  await button("Add project").first().click();
  const places = page.locator(".menu__action:visible");
  await places.first().waitFor();
  expect((await places.allTextContents()).slice(0, 2)).toEqual(["Create project…", isLinux ? "Linux" : "Windows"]);
  await page.keyboard.press("Escape");

  await button("New tab").click();
  await page
    .locator(".menu__action:visible", { hasText: isLinux ? "bash" : "PowerShell" })
    .first()
    .waitFor();
  await shot("menu");
  if (isLinux)
    expect((await page.locator(".menu__action:visible").allTextContents()).join()).not.toMatch(/Win|WSL|Power/);
  await page.keyboard.press("Escape");
});

it("runs a terminal in it, and the keys of the user reach it", async () => {
  const [project] = (await call("getState")).projects;
  if (!project) throw new Error("No project");
  const tab = await call("openTerminal", project.id, {});
  const field = page.locator(".terminal-view--current:not([hidden]) .command-field__text");
  await field.waitFor({ timeout: 20_000 });
  await field.click();
  await page.keyboard.type(`node -p "'x'.repeat(250)+'end'"`);
  await page.keyboard.press("Enter");
  await until("the answer", async () => (await shown(tab.id)).replace(/\s/g, "").includes("xxxend"), 20_000);
  await shot("terminal");
  // The screen may be a canvas that nobody can read, so its picture is looked at: 250 letters are not a few points.
  const looksWritten = async () => {
    const picture = await page.locator(".terminal-view--current:not([hidden]) .xterm-screen").screenshot();
    return page.evaluate(async (bytes) => {
      const image = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
      const pen = new OffscreenCanvas(image.width, image.height).getContext("2d");
      pen?.drawImage(image, 0, 0);
      const { data } = pen?.getImageData(0, 0, image.width, image.height) ?? { data: [] };
      return Array.from(data).filter((value, at) => at % 4 === 1 && value > 150).length > 1500;
    }, Array.from(picture));
  };
  await until("the letters on the screen", looksWritten);
});

// The page draws the terminal itself there, see `start`, so its rows can be read.
it.runIf(isLinux)("wraps the lines anew when the window becomes narrow, and keeps them apart", async () => {
  const rows = async () => {
    const all = await page.locator(".terminal-view--current:not([hidden]) .xterm-rows > div").allTextContents();
    return all.map((row) => row.trim()).filter((row) => /^(x+(end)?|y+z*|z+)$/.test(row));
  };
  const size = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.getSize() ?? []);
  const resize = ([width = 0, height = 0]: number[]) =>
    app.evaluate(({ BrowserWindow }, to) => BrowserWindow.getAllWindows()[0]?.setSize(...to), [width, height] as const);
  const first = await size();
  // `shown` has told the shell another width; from here on it knows that of the window.
  await resize([(first[0] ?? 1200) - 60, first[1] ?? 800]);
  // The console of Windows does not tell a full line from a wrapped one, a terminal of Linux does.
  await page.keyboard.type(`node -p "'y'.repeat(process.stdout.columns)+'\\n'+'zzz'"`);
  await page.keyboard.press("Enter");
  await until("the short line", async () => (await rows()).includes("zzz"));
  const [before, wide] = [await rows(), await size()];
  const letters = before.join("");
  await resize([760, wide[1] ?? 800]);
  await until("more rows with the same letters", async () => {
    const now = await rows();
    return now.length > before.length && now.join("") === letters;
  });
  expect(await rows()).toContain("zzz");
  await resize(wide);
  await until("the rows from before", async () => (await rows()).join() === before.join());
});

it.runIf(isLinux)("finds the programs that only a login shell knows", async () => {
  const env = await app.evaluate(() => process.env.PATH);
  expect(env?.split(":")).toContain(join(home, "tools"));
});

it("shows a file and the settings", async () => {
  const [project] = (await call("getState")).projects;
  await call("openFile", project?.id ?? "", "a.txt");
  await page.locator(".file-view").getByText("hello").waitFor();
  await button(isLinux ? "Show in its folder" : "Show in Explorer").waitFor();
  await page.keyboard.press("Control+,");
  await page.getByRole("dialog", { name: "Settings" }).waitFor();
  await page.getByRole("dialog").getByRole("button", { name: "Notifications" }).click();
  await shot("settings");
  expect(await page.getByText("Number on the icon in the taskbar").count()).toBe(isLinux ? 0 : 1);
  await page.getByRole("dialog").getByRole("button", { name: "Files" }).click();
  await page.getByLabel("Program file").setInputFiles(process.execPath);
  await until("the editor", async () => (await call("getState")).settings.editor === process.execPath);
  await page.keyboard.press("Escape");
});

it("talks to an agent, and shows what has changed in git", async () => {
  await button("New tab").click();
  await page.locator(".menu:popover-open").getByRole("button", { name: "Session with an agent…" }).click();
  await page.locator(".worker", { hasText: "Claude Code" }).first().getByRole("radio").check();
  await button("Open").click();
  const field = page.locator(".composer textarea:visible");
  await field.fill("hello there");
  await field.press("Enter");
  await page.getByText("got: hello there").first().waitFor({ timeout: 20_000 });
  await button("Git").click();
  await page.locator(".side-panel").getByText("a.txt").first().waitFor();
  await shot("chat");
});

it("shows a page of a server on this computer in the window", async () => {
  const server = createServer((_request, response) => {
    response.setHeader("content-type", "text/html");
    response.end("<title>Shop</title><body style='background:#00ff00'>");
  }).listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;
    const [project] = (await call("getState")).projects;
    await call("openBrowser", project?.id ?? "", `http://localhost:${port}/`);
    await page.locator(".tab-bar__tab", { hasText: "Shop" }).waitFor();
    // The page is a view of its own over the window.
    const colour = () =>
      app.evaluate(async ({ webContents }) => {
        const shop = webContents.getAllWebContents().find((one) => one.getTitle() === "Shop");
        const [blue, green, red] = (await shop?.capturePage())?.toBitmap() ?? [];
        return `${red} ${green} ${blue}`;
      });
    await until("the green page", async () => (await colour()) === "0 255 0");
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

it("has everything again after a restart", async () => {
  const before = (await call("getState")).tabs.map(({ id }) => id);
  await app.close();
  await start();
  const { tabs, projects } = await call("getState");
  expect(tabs.map(({ id }) => id)).toEqual(before);
  expect(projects).toHaveLength(1);
  const terminal = tabs.find((tab): tab is TerminalTab => tab.kind === "terminal");
  await call("setActiveTab", projects[0]?.id ?? "", terminal?.id ?? "");
  await page.locator(".terminal-view--current:not([hidden]) .command-field__text").waitFor({ timeout: 20_000 });
  await shot("again");
  expect(problems).toEqual([]);
});
