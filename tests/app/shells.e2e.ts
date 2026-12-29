import { execFileSync } from "node:child_process";
import { readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, it, vi } from "vitest";
import { TabFolders } from "../../src/main/accounts/status";
import { statusTellers } from "../../src/main/agents";
import { statusSettings } from "../../src/main/agents/claude/status-line";
import { findFolder, goneFolders } from "../../src/main/env/folders";
import { wslLoginArgs } from "../../src/main/env/run";
import type { Store } from "../../src/main/store";
import { launchShell } from "../../src/main/terminal/shells";
import type { TerminalTab } from "../../src/shared/types";
import { by, CMD, DISTRO, inLinux, isLinux, LINUX, pathInLinux, startStage, until } from "./harness";

const stage = await startStage("shells");
const { project, linuxProject, linuxFolder } = stage;

const onWindows: [string, string, RegExp, string][] = [
  ["powershell", "(Get-Location).Path", /мой проект/, "Start-Sleep 3"],
  ["gitbash", "pwd", /мой проект/, "sleep 3"],
  [LINUX, "pwd", /\/mnt\/c\/.*мой проект/, "sleep 3"],
];
it.each(by(onWindows, [[LINUX, "pwd", /\n\/tmp\/.*мой проект/, "sleep 3"]]))(
  "%s starts in the project folder and reports its commands",
  async (shell, command, answer, sleep) => {
    const tab = await stage.openShell(project, shell);
    const before = (await stage.output(tab)).length;
    await stage.type(command);
    await until("the shell answers", async () => answer.test((await stage.output(tab)).slice(before)));
    await until("the shell is idle", async () => (await stage.tabState(tab)) === "idle");
    await stage.type(sleep);
    await until("the tab works", async () => (await stage.tabState(tab)) === "working", 2900);
    await until("the tab is idle again", async () => (await stage.tabState(tab)) === "idle");
  },
);

it.runIf(!isLinux)("an agent in WSL gets the shell with the profiles also from another login shell", async () => {
  // Stands in for the list of users: the login shell is dash.
  inLinux(`mkdir ${linuxFolder}/bin && printf '#!/bin/sh\\necho u:x:1:1::/:/bin/dash\\n' > ${linuxFolder}/bin/getent`);
  inLinux(`chmod +x ${linuxFolder}/bin/getent && printf /acc2 > ${linuxFolder}/bin/claude`);
  const scripts = resolve(import.meta.dirname, "../../resources/shell");
  const start = async (forAgent: boolean) => {
    const place = { env: LINUX, path: linuxFolder } as const;
    const { file, args } = await launchShell(place.env, place, scripts, forAgent);
    const at = args.indexOf("--exec") + 1;
    const variables = [`PATH=${linuxFolder}/bin:/usr/bin:/bin`, `ADE_RUN_DIR=${linuxFolder}/bin`];
    const path = [...args.slice(0, at), "env", ...variables, ...args.slice(at)];
    const input = 'echo "bash=[$BASH_VERSION] profile=[$CLAUDE_CONFIG_DIR] $(command -V claude | head -1)"\nexit\n';
    return execFileSync(file, path, { input, encoding: "utf8", stdio: ["pipe", "pipe", "ignore"] });
  };
  expect(await start(true)).toMatch(/bash=\[\d.*\] profile=\[\] claude is a function/);
  const ordinary = await start(false);
  expect(ordinary).toContain("bash=[] profile=[/acc2]");
  expect(ordinary).toContain("start it again");
});

it.runIf(!isLinux)("asks an agent in WSL about its login through another login shell", () => {
  // Only the files of the user's own shell say where the agent is.
  inLinux(`mkdir -p ${linuxFolder}/me/agent && echo 'PATH=$PATH:$HOME/agent; echo noise' > ${linuxFolder}/me/.profile`);
  inLinux(
    `printf '#!/bin/sh\necho "$KEY $PWD $1"\n' > ${linuxFolder}/me/agent/only-here && chmod +x ${linuxFolder}/me/agent/only-here`,
  );
  const args = wslLoginArgs(DISTRO, ["only-here", "it's"], linuxFolder, { KEY: "a b" });
  const at = args.indexOf("--exec") + 1;
  // The stand-in of `getent` from the test before.
  const variables = [`HOME=${linuxFolder}/me`, `PATH=${linuxFolder}/bin:/usr/bin:/bin`];
  const line = [...args.slice(0, at), "env", ...variables, ...args.slice(at)];
  const answer = execFileSync("wsl.exe", line, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  expect(answer).toBe(`a b ${linuxFolder} it's\n`);
});

it.runIf(!isLinux)("cmd starts in the project folder", async () => {
  const tab = await stage.openShell(project, "cmd");
  await until("the prompt has the folder", async () => /мой проект>/.test(await stage.output(tab)));
});

it.runIf(!isLinux)("a WSL project opens in WSL and in Windows shells", async () => {
  const name = linuxFolder.split("/").at(-1) ?? "";
  const inside = await stage.openShell(linuxProject, LINUX);
  await stage.type("pwd");
  await until("the folder in WSL", async () => (await stage.output(inside)).includes(`\n${linuxFolder}`));
  const outside = await stage.openShell(linuxProject, "powershell");
  await until("the folder in PowerShell", async () => (await stage.output(outside)).includes(`${name}>`));
});

it.runIf(!isLinux)("cmd shows a batch file as running after a key at its pause", async () => {
  writeFileSync(join(stage.folder, "pause.bat"), "pause\r\nping -n 4 127.0.0.1 > nul\r\n");
  const tab = await stage.openShell(project, "cmd");
  await stage.type(".\\pause.bat");
  await until("the pause", async () => />pause\s/.test(await stage.output(tab)));
  await new Promise((done) => setTimeout(done, 500));
  await stage.page.keyboard.press("Space");
  await until("the next step runs", async () => (await stage.output(tab)).includes("ping -n 4"));
  await new Promise((done) => setTimeout(done, 500));
  expect(await stage.tabState(tab)).toBe("working");
  await until("the tab is idle again", async () => (await stage.tabState(tab)) === "idle");
});

it.runIf(!isLinux)("cmd waits for a command while a program prints in the background", async () => {
  writeFileSync(join(stage.folder, "server.js"), "console.log('listening'); setTimeout(() => {}, 5000);");
  const tab = await stage.openShell(project, "cmd");
  await stage.type("start /b node server.js");
  await until("the program", async () => />\s*listening/.test(await stage.output(tab)));
  await new Promise((done) => setTimeout(done, 500));
  expect(await stage.tabState(tab)).toBe("idle");
});

it.runIf(!isLinux)("cmd shows a running command", async () => {
  const tab = await stage.openShell(project, "cmd");
  await stage.type("ping -n 3 127.0.0.1 > nul");
  await until("the tab works", async () => (await stage.tabState(tab)) === "working");
  await until("the tab is idle again", async () => (await stage.tabState(tab)) === "idle");
});

it.runIf(!isLinux).each(["cmd", "powershell"])("%s shows a batch file as running until its end", async (shell) => {
  writeFileSync(join(stage.folder, "steps.bat"), "ping -n 2 127.0.0.1 > nul\r\nping -n 3 127.0.0.1 > nul\r\n");
  const tab = await stage.openShell(project, shell);
  await stage.type(".\\steps.bat");
  await until("the second step runs", async () => (await stage.output(tab)).includes("ping -n 3"));
  await new Promise((done) => setTimeout(done, 500));
  expect(await stage.tabState(tab)).toBe("working");
  await until("the tab is idle again", async () => (await stage.tabState(tab)) === "idle");
});

it("uses the user's own alias and function for an agent under the profile of the project", async () => {
  const home = inLinux("mktemp -d /tmp/ade-test-XXXXXX");
  const show = `'#!/bin/sh' 'echo "$0 [$CLAUDE_CONFIG_DIR$CODEX_HOME] $*"'`;
  inLinux(
    `cd ${home} && mkdir bin run && touch .hushlogin && printf '%s\\n' ${show} | tee bin/claude bin/codex mine > /dev/null`,
  );
  inLinux(`cd ${home} && chmod +x bin/* mine && printf /acc2 > run/claude && printf /acc3 > run/codex`);
  inLinux(`printf '%s\\n' "alias claude='~/mine --alias'" 'codex() { command codex --own "$@"; }' > ${home}/.bashrc`);
  const script = pathInLinux(join(import.meta.dirname, "../../resources/shell/ade.bash"));
  const start = `HOME=${home} ADE_RUN_DIR=${home}/run bash --rcfile ${script} -ic`;
  const shown = inLinux(
    `${start} 'set -u; PATH=~/bin:$PATH; claude "a b"; codex c; echo "[\${CLAUDE_CONFIG_DIR-}]"' 2>/dev/null; rm -r ${home}`,
  );
  expect(shown.split("\n").slice(-3)).toEqual([
    `${home}/mine [/acc2] --alias a b`,
    `${home}/bin/codex [/acc3] --own c`,
    "[]",
  ]);
});

it("makes an agent in Linux tell its status and keeps the user's own status line", () => {
  const home = inLinux("mktemp -d /tmp/ade-test-XXXXXX");
  inLinux(
    `cd ${home} && mkdir bin run work && touch .hushlogin && printf '%s\\n' '#!/bin/sh' 'echo "$*"' > bin/claude && chmod +x bin/claude`,
  );
  inLinux(`echo '{}' > ${home}/run/status-settings.json`);
  const script = pathInLinux(join(import.meta.dirname, "../../resources/shell/ade.bash"));
  const claude = (args: string) => {
    const line = `set -u; cd ${home}/work; PATH=~/bin:$PATH; claude ${args}`;
    const shown = inLinux(`HOME=${home} ADE_RUN_DIR=${home}/run bash --rcfile ${script} -ic '${line}' 2>/dev/null`);
    return shown.split("\n").at(-1);
  };
  const settings = `${home}/run/status-settings.json`;
  expect(claude("--resume x")).toBe(`--settings ${settings} --resume x`);
  expect(claude('"two words"')).toBe(`--settings ${settings} two words`);
  expect(claude("")).toBe(`--settings ${settings}`);
  // The name of a subcommand after the settings would be a message to the agent.
  expect(claude("logs x")).toBe("logs x");
  // The settings do not know this status line of the user yet.
  const mine = `${home}/.claude/settings.json`;
  inLinux(`mkdir ${home}/.claude ${home}/work/.claude && echo '{"statusLine":{}}' > ${mine}`);
  expect(claude("--resume x")).toBe("--resume x");
  inLinux(`printf %s ${mine} > ${home}/run/status-line && touch -d '+1 minute' ${settings}`);
  expect(claude("--resume x")).toBe(`--settings ${settings} --resume x`);
  // It has changed since then, or the folder has its own.
  inLinux(`touch -d '+2 minutes' ${mine}`);
  expect(claude("--resume x")).toBe("--resume x");
  inLinux(`touch -d '-1 minute' ${mine} && cp -p ${mine} ${home}/work/.claude/settings.local.json`);
  expect(claude("--resume x")).toBe("--resume x");
  const tell = (own: string, input: string) => {
    const { statusLine } = JSON.parse(statusSettings(LINUX, "", { command: own }) ?? "");
    const args = [`ADE_RUN_DIR=${home}/run`, "sh", "-c", statusLine.command];
    const [file, before] = by<[string, string[]]>(["wsl.exe", ["-d", DISTRO, "--exec", "env"]], ["env", []]);
    const shown = execFileSync(file, [...before, ...args], { input, encoding: "utf8" });
    return [shown.trim(), inLinux(`cat ${home}/run/status.json`)];
  };
  expect(tell("wc -c # mine", "12345")).toEqual(["5", "12345"]);
  // Also with a command that does not read what the agent tells.
  expect(tell("echo hi", "67890")).toEqual(["hi", "67890"]);
  inLinux(`rm -r ${home}`);
});

it("finds the status line of the user in Linux, also behind a link, and follows the folder", async () => {
  const home = inLinux("mktemp -d /tmp/ade-test-XXXXXX");
  const settings = (command: string) => JSON.stringify({ statusLine: { type: "command", command } });
  inLinux(
    `cd ${home} && mkdir -p bin dots .claude work/.claude && touch .hushlogin && ln -s ../dots/s.json .claude/settings.json`,
  );
  inLinux(
    `cd ${home} && echo '${settings("echo mine")}' > dots/s.json && echo '${settings("echo here")}' > work/.claude/settings.json`,
  );
  inLinux(`cd ${home} && printf '%s\\n' '#!/bin/sh' 'echo "$*"' > bin/claude && chmod +x bin/claude`);
  vi.stubEnv(by("ADE_WSL_HOME", "HOME"), home);
  const env = LINUX;
  const tab = { id: "t", projectId: "p", kind: "terminal", title: "t", shell: env, cwd: home } as TerminalTab;
  const store = { state: { projects: [], accounts: [], tabs: [tab] } } as unknown as Store;
  const run = join(stage.dataDir, "run-links");
  const tabRun = join(run, "t", by(DISTRO, "linux"));
  const folders = new TabFolders(store, run, { accept: () => undefined }, () => undefined, statusTellers());
  const file = (name: string) => readFileSync(join(tabRun, name), "utf8");
  const script = pathInLinux(join(import.meta.dirname, "../../resources/shell/ade.bash"));
  const claude = (folder: string) => {
    const variables = `HOME=${home} ADE_RUN_DIR='${pathInLinux(tabRun)}'`;
    const line = `cd ${folder}; PATH=~/bin:$PATH; claude -c`;
    return inLinux(`${variables} bash --rcfile ${script} -ic '${line}' 2>/dev/null`).split("\n").at(-1);
  };
  await folders.prepare(tab);
  expect(file("status-line")).toBe(`${home}/.claude/settings.json`);
  expect(file("status-settings.json")).toContain("echo mine");
  expect(claude(home)).toMatch(/^--settings .*status-settings\.json -c$/);
  // The app does not know the line of this folder yet, so the agent starts without its settings.
  expect(claude(`${home}/work`)).toBe("-c");
  tab.cwd = `${home}/work`;
  folders.follow("t");
  await until("the line of the folder", async () => file("status-line") === `${home}/work/.claude/settings.json`);
  expect(file("status-settings.json")).toContain("echo here");
  expect(claude(`${home}/work`)).toMatch(/^--settings .* -c$/);
  // The user has saved the own settings again with the same line: they are newer now.
  utimesSync(join(tabRun, "status-settings.json"), 1, 1);
  expect(claude(`${home}/work`)).toBe("-c");
  await folders.prepare(tab);
  expect(claude(`${home}/work`)).toMatch(/^--settings .* -c$/);
  vi.unstubAllEnvs();
  inLinux(`rm -r ${home}`);
});

it("keeps what the user's files declare", async () => {
  // A home folder of the test: the user's own files stay as they are.
  const home = inLinux("mktemp -d /tmp/ade-test-XXXXXX");
  inLinux(`printf '%s\\n' 'declare -A COLORS=([a]=red)' 'declare -x MINE=1' > ${home}/.bashrc`);
  const script = pathInLinux(join(import.meta.dirname, "../../resources/shell/ade.bash"));
  const shown = inLinux(
    `HOME=${home} bash --rcfile ${script} -ic 'echo "[\${COLORS[a]}] [$MINE]"' 2>/dev/null; rm -r ${home}`,
  );
  expect(shown.split("\n").at(-1)).toBe("[red] [1]");
});

it.runIf(!isLinux)("tells a folder of WSL that is gone from one on a drive that is not connected", async () => {
  const find = (path: string) => findFolder(LINUX, path);
  const paths = [linuxFolder, `${linuxFolder}/none`, "/mnt/c/Windows", "/mnt/c/ade none", "/mnt/b/x"];
  expect(await Promise.all(paths.map(find))).toEqual(["there", "gone", "there", "gone", "unknown"]);
  // More of them than one command can hold.
  const many = Array.from({ length: 400 }, (_, index) => `${linuxFolder}/${"it's far away ".repeat(8)}${index}`);
  expect(await goneFolders(LINUX, [...paths, ...many])).toEqual([paths[1], paths[3], ...many]);
});

it("an ended shell can be started again", async () => {
  const tab = await stage.openShell(project, CMD);
  await stage.type("exit 3");
  await until("the failure is shown", async () => (await stage.tabState(tab)) === "error");
  await stage.page.getByRole("button", { name: "Start again" }).click();
  await until("the shell runs again", async () => (await stage.tabState(tab)) === "idle");
  await stage.page.getByText("The process has ended.").waitFor({ state: "detached" });
  await until("the prompt", async () => /[>$]\s*$/.test(await stage.output(tab)));
  await stage.page.keyboard.type(by("echo again^!", "echo again''!"));
  await stage.page.keyboard.press("Enter");
  await until("the typed command", async () => (await stage.output(tab)).includes("again!"));
});
