import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, expect, it } from "vitest";
import { cleanEnv } from "../../src/main/env/exec";

const WRAPPER = resolve(import.meta.dirname, "../../resources/shell/cmd");
const root = mkdtempSync(join(tmpdir(), "ade-cmd-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

it.each([866, 437])(
  "finds an agent and its profile in folders with any letters, code page %i",
  (codePage) => {
    const [agents, run] = ["агенты", "run"].map((name) => join(root, String(codePage), name));
    for (const folder of [agents, run]) mkdirSync(folder, { recursive: true });
    const profile = "C:\\Users\\Иван\\.claude-acc2";
    writeFileSync(join(run, "claude"), profile);
    // Stands in for the agent.
    const print = "console.log(JSON.stringify([process.env.CLAUDE_CONFIG_DIR, ...process.argv.slice(1)]))";
    writeFileSync(join(agents, "claude.cmd"), `@"${process.execPath}" -e "${print}" -- %*\r\n`);
    const env = cleanEnv({ ADE_RUN_DIR: run, PATH: `${WRAPPER};${agents};${process.env.PATH}` });
    const command = `chcp ${codePage} >nul & claude one "two 2" & chcp`;
    const { stdout } = spawnSync("cmd.exe", ["/d", "/s", "/c", `"${command}"`], {
      env,
      encoding: "latin1",
      windowsHide: true,
      windowsVerbatimArguments: true,
    });
    const [answer, page] = stdout.trim().split(/\r?\n/);
    expect(JSON.parse(Buffer.from(answer, "latin1").toString("utf8"))).toEqual([profile, "one", "two 2"]);
    expect(page).toContain(String(codePage));
  },
  30_000,
);

const MINE = '{"statusLine":{"type":"command","command":"mine"}}';

/** Folders for an agent, a tab and a user without settings. */
function place(name: string) {
  const [agents, run, home, work] = ["agents", "it's run", "home", "work"].map((part) => join(root, name, part));
  for (const folder of [agents, run, join(home, ".claude"), join(work, ".claude")])
    mkdirSync(folder, { recursive: true });
  const env = cleanEnv({
    ...{ ADE_RUN_DIR: run, USERPROFILE: home, CLAUDE_CONFIG_DIR: undefined },
    PATH: `${WRAPPER};${agents};${process.env.PATH}`,
  });
  const settings = join(run, "status-settings.json");
  writeFileSync(settings, "{}");
  return { agents, run, home, work, env, settings };
}

it("gives the agent the settings of its tab, before those of the user", () => {
  const { agents, home, work, env, settings } = place("cmd");
  writeFileSync(join(agents, "claude.cmd"), "@echo [%*]\r\n");
  const run = (args: string) => {
    const options = { env, cwd: work, encoding: "utf8", windowsHide: true, windowsVerbatimArguments: true } as const;
    return spawnSync("cmd.exe", ["/d", "/s", "/c", `"claude${args}"`], options).stdout.trim();
  };
  const more = `--settings "${settings}"`;
  expect(run(" --resume x")).toBe(`[${more} --resume x]`);
  expect(run("")).toBe(`[${more}]`);
  expect(run(' "fix & test (it)"')).toBe(`[${more} "fix & test (it)"]`);
  expect(run(' "say \\"hi\\" now"')).toBe(`[${more} "say \\"hi\\" now"]`);
  // The name of a subcommand after the settings would be a message to the agent.
  expect(run(" logs x")).toBe("[logs x]");
  // The browser comes also to a user with a status line, by the same rule.
  writeFileSync(join(env.ADE_RUN_DIR ?? "", "browser.json"), "{}");
  const web = `"--mcp-config=${join(env.ADE_RUN_DIR ?? "", "browser.json")}" --allowedTools=mcp__ade-browser`;
  expect(run(" --resume x")).toBe(`[${more} ${web} --resume x]`);
  expect(run(" logs x")).toBe("[logs x]");
  writeFileSync(join(home, ".claude", "settings.json"), MINE);
  expect(run(" --resume x").replace(/ +/g, " ")).toBe(`[${web} --resume x]`);
  writeFileSync(join(home, ".claude", "settings.json"), "{}");
  rmSync(join(env.ADE_RUN_DIR ?? "", "browser.json"));
  // The user's own status line stays, that of the profile and that of the folder.
  for (const folder of [join(home, ".claude"), join(work, ".claude")]) {
    writeFileSync(join(folder, "settings.json"), MINE);
    expect(run(" --resume x")).toBe("[--resume x]");
    writeFileSync(join(folder, "settings.json"), "{}");
  }
}, 40_000);

it("puts the settings into the line of PowerShell and changes nothing else", () => {
  const { agents, home, work, env, settings } = place("ps");
  writeFileSync(join(agents, "claude.cmd"), "@echo off\r\n");
  const script = resolve(import.meta.dirname, "../../resources/shell/ade.ps1");
  const lines = [
    "claude",
    "claude --resume x -- a,b | more",
    "claude.cmd -c",
    'claude "fix it"',
    "claude 'fix it' -c",
    "claude logs x",
    "claude 'logs' x",
    "claudette x",
    "echo claude",
    "claude",
  ];
  const command = [
    `. ([ScriptBlock]::Create([IO.File]::ReadAllText('${script}')))`,
    "[Console]::OutputEncoding = [Text.Encoding]::UTF8",
    ...lines.slice(0, -1).map((line) => `__ade_line '${line.replaceAll("'", "''")}'`),
    "function claude { }",
    `__ade_line '${lines.at(-1)}'`,
  ].join("\n");
  const show = () => {
    const options = { env, cwd: work, encoding: "utf8", windowsHide: true } as const;
    const encoded = Buffer.from(command, "utf16le").toString("base64");
    const { stdout } = spawnSync("powershell.exe", ["-NoProfile", "-EncodedCommand", encoded], options);
    return stdout.trim().split(/\r?\n/);
  };
  rmSync(settings);
  expect(show()).toEqual(lines);
  writeFileSync(settings, "{}");
  const more = ` --settings '${settings.replace("'", "''")}'`;
  expect(show()).toEqual([
    `claude${more}`,
    `claude${more} --resume x -- a,b | more`,
    `claude.cmd${more} -c`,
    `claude${more} "fix it"`,
    `claude${more} 'fix it' -c`,
    ...lines.slice(5),
  ]);
  // The user's own status line stays, that of the profile and that of the folder.
  for (const folder of [join(home, ".claude"), join(work, ".claude")]) {
    writeFileSync(join(folder, "settings.json"), MINE);
    expect(show()).toEqual(lines);
    writeFileSync(join(folder, "settings.json"), "{}");
  }
  // The browser comes also to a user with a status line, by the same rule.
  const file = join(env.ADE_RUN_DIR ?? "", "browser.json");
  writeFileSync(file, "{}");
  const web = ` '--mcp-config=${file.replace("'", "''")}' --allowedTools=mcp__ade-browser`;
  expect(show().slice(0, 6)).toEqual([
    `claude${more}${web}`,
    `claude${more}${web} --resume x -- a,b | more`,
    `claude.cmd${more}${web} -c`,
    `claude${more}${web} "fix it"`,
    `claude${more}${web} 'fix it' -c`,
    "claude logs x",
  ]);
  rmSync(settings);
  expect(show()[0]).toBe(`claude${web}`);
}, 60_000);
