import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { cleanEnv } from "../../src/main/env/exec";

const WRAPPER = resolve(import.meta.dirname, "../../resources/shell/cmd");
const TITLE = "tui.terminal_title=['activity','thread-id','context-used']";
// Node starts slowly while all the other tests run.
vi.setConfig({ testTimeout: 20_000 });
const root = mkdtempSync(join(tmpdir(), "ade-cmd-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** The last line of a script of npm: its `goto` ends all batch files, and their variables are gone. */
const npm = (command: string) => `@echo off\r\nsetlocal\r\nendLocal & goto #_undefined_# 2>NUL || ${command}\r\n`;

/** Starts the agent in a cmd tab. Only stand-ins are on PATH, never the user's own agents. */
function start(name: string, line: string, scripts: Record<string, string>, codePage = 866, browser = "") {
  const [agents, run] = ["агенты & (1)", "run"].map((part) => join(root, name, part));
  for (const [file, text] of Object.entries(scripts)) {
    mkdirSync(dirname(join(agents, file)), { recursive: true });
    writeFileSync(join(agents, file), text);
  }
  mkdirSync(run, { recursive: true });
  for (const agent of ["codex", "claude"]) writeFileSync(join(run, agent), `C:\\Users\\Иван\\.${agent}-work`);
  if (browser) writeFileSync(join(run, "browser-codex"), browser);
  const system = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
  const env = cleanEnv({ ADE_RUN_DIR: run, PATH: [WRAPPER, agents, dirname(process.execPath), system].join(";") });
  const options = { env, encoding: "utf8", windowsHide: true, windowsVerbatimArguments: true } as const;
  return spawnSync("cmd.exe", ["/d", "/s", "/c", `"chcp ${codePage} >nul & ${line}"`], options);
}

const PRINT = "console.log(JSON.stringify([process.env.CODEX_HOME, ...process.argv.slice(2)]))";

describe("codex in a cmd tab", () => {
  it.each([866, 437])("keeps its profile behind the script of npm, code page %i", (codePage) => {
    const scripts = {
      "codex.cmd": npm(`"${process.execPath}" "%~dp0node_modules\\@openai\\codex\\bin\\codex.js" %*`),
      "node_modules/@openai/codex/package.json": "{}",
      "node_modules/@openai/codex/bin/codex.js": `${PRINT}; process.exitCode = 5;`,
    };
    const { stdout, status } = start(`npm ${codePage}`, 'codex one "two ^& (2)"', scripts, codePage);
    expect(JSON.parse(stdout)).toEqual(["C:\\Users\\Иван\\.codex-work", "-c", TITLE, "one", "two ^& (2)"]);
    expect(status).toBe(5);
  });

  it("gets the browser when the app has written how", () => {
    writeFileSync(join(root, "print-web.js"), PRINT);
    const scripts = { "codex.cmd": npm(`"${process.execPath}" "${join(root, "print-web.js")}" %*`) };
    const option = "mcp_servers.ade-browser={command='C:\\Кто & где (1)\\ADE.exe',args=['a,b=c'],env={A='1'}}";
    const { stdout } = start("web", "codex resume x", scripts, 866, option);
    expect(JSON.parse(stdout).slice(1)).toEqual(["-c", TITLE, "-c", option, "resume", "x"]);
  });

  it("keeps its profile behind any other script that ends in this way", () => {
    writeFileSync(join(root, "print.js"), PRINT);
    const scripts = { "codex.cmd": npm(`"${process.execPath}" "${join(root, "print.js")}" %*`) };
    const { stdout } = start("other", "codex resume x", scripts);
    expect(JSON.parse(stdout)).toEqual(["C:\\Users\\Иван\\.codex-work", "-c", TITLE, "resume", "x"]);
  });
});

it("claude keeps its profile behind such a script too", () => {
  const print = join(root, "print-claude.js");
  writeFileSync(print, PRINT.replace("CODEX_HOME", "CLAUDE_CONFIG_DIR"));
  const { stdout } = start("claude", "claude one", { "claude.cmd": npm(`"${process.execPath}" "${print}" %*`) });
  expect(JSON.parse(stdout)).toEqual(["C:\\Users\\Иван\\.claude-work", "one"]);
});
