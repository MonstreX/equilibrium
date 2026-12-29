import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { Tab } from "../../src/shared/types";
import { by, DISTRO, isLinux, LINUX, startStage, until } from "./harness";

const stage = await startStage("agents");
const { project, folder } = stage;

// Stand-ins found first on PATH: the user's real agents and profiles are never started.
writeFileSync(join(folder, "claude.cmd"), "@echo profile=[%CLAUDE_CONFIG_DIR%] args=[%*]\r\n");
writeFileSync(join(folder, "codex"), '#!/bin/sh\nprintf "%s\\n" "profile=[$CODEX_HOME] args=[$*]"\n', { mode: 0o755 });

function setProfile(tab: Tab, env: string, agent: string, profile: string): void {
  const run = join(stage.runDir, tab.id, env);
  mkdirSync(run, { recursive: true });
  writeFileSync(join(run, agent), profile);
}

/** The path of the settings may go over the end of the line. */
const seen = async (tab: Tab) => (await stage.output(tab)).replace(/\r?\n/g, "");

it.runIf(!isLinux)("claude in PowerShell takes the profile at the moment of the call", async () => {
  const tab = await stage.openShell(project, "powershell");
  await stage.type('$env:PATH = "$PWD;$env:PATH"');
  await stage.type("claude 'one 1'");
  await until("no profile", async () =>
    /profile=\[\] args=\[--settings \S+status-settings\.json --mcp-config=\S+browser\.json --allowedTools=mcp__ade-browser "?one 1"?\]/.test(
      await seen(tab),
    ),
  );
  setProfile(tab, "win", "claude", "C:\\test\\acc-2");
  await stage.type("claude -c two -- --three");
  await until("new profile", async () =>
    /profile=\[C:\\test\\acc-2\] args=\[--settings \S+status-settings\.json --mcp-config=\S+browser\.json --allowedTools=mcp__ade-browser -c two -- --three\]/.test(
      await seen(tab),
    ),
  );
  // A subcommand stays the first word: after the settings it would be a message to the agent.
  await stage.type("claude logs x");
  await until("the subcommand", async () => (await seen(tab)).includes("args=[logs x]"));
  await stage.type('"left=[$env:CLAUDE_CONFIG_DIR]"');
  await until("the shell itself is unchanged", async () => (await stage.output(tab)).includes("left=[]"));
});

it("codex in Linux takes the profile at the moment of the call", async () => {
  const tab = await stage.openShell(project, LINUX);
  await stage.type('PATH="$PWD:$PATH"');
  await stage.type("codex 'one 1'");
  // The title of Codex tells the app which conversation is open.
  const title = "-c tui.terminal_title=['activity','thread-id','context-used']";
  const OPTIONS = by(
    /^-c mcp_servers\.ade-browser=\{command='\/mnt\/.+browser-key'\],env=.+'approve',tool_timeout_sec=\d+\} /,
    /^-c mcp_servers\.ade-browser=\{command='\/.+browser-key'\],env=.+'approve',tool_timeout_sec=\d+\} /,
  );
  const called = (profile: string, message: string) => async () => {
    const [, options] = (await seen(tab)).split(`profile=[${profile}] args=[${title} `);
    return OPTIONS.test(options ?? "") && options?.includes(`} ${message}]`);
  };
  await until("no profile", called("", "one 1"));
  setProfile(tab, by(DISTRO, "linux"), "codex", "/tmp/acc 2");
  await stage.type("codex two");
  await until("new profile", called("/tmp/acc 2", "two"));
});

it("a dropped file becomes a path of the tab's environment", async () => {
  const { page } = stage;
  await page.evaluate(() => {
    const input = document.createElement("input");
    input.type = "file";
    input.id = "test-file";
    document.body.append(input);
  });
  await page.setInputFiles("#test-file", join(folder, "favicon.png"));
  await stage.type("clear");
  await page.keyboard.type("ls ");
  await page.evaluate(() => {
    const input = document.querySelector<HTMLInputElement>("#test-file");
    const data = new DataTransfer();
    for (const file of input?.files ?? []) data.items.add(file);
    const target = document.querySelector(".terminal-view:not([hidden]) .xterm-screen");
    target?.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }));
    input?.remove();
  });
  // What gets to the shell before its prompt is ready comes into the input field as well.
  await until("the quoted path", async () =>
    by(/^ls '\/mnt\/c\/.*мой проект\/favicon\.png' ?$/, /^ls '\/tmp\/.*мой проект\/favicon\.png' ?$/).test(
      await (await stage.field()).inputValue(),
    ),
  );
  expect(stage.problems).toEqual([]);
});
