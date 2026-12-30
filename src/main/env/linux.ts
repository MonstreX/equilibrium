import { accessSync, constants, readFileSync, statSync } from "node:fs";
import { symlink } from "node:fs/promises";
import { homedir, userInfo } from "node:os";
import { basename, isAbsolute, join } from "node:path";
import { LINUX_SHELLS } from "@shared/env";
import { t } from "@shared/texts";
import type { ShellInfo } from "@shared/types";
import { run } from "./exec";
import type { Host } from "./host-contract";
import { heldInLinux } from "./linux-holder";
import { commandLine, endTree, MarkedProcesses } from "./linux-processes";
import { START_LOGIN_SHELL } from "./login-shell";
import { loginVariables } from "./login-variables";
import { findOnPath } from "./on-path";

function isProgram(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

const findProgram = (name: string): string | undefined => findOnPath(name).find(isProgram);

/** Editors with a window of their own. Without one of them the user has to choose. */
const EDITORS = ["code", "codium", "gnome-text-editor", "gedit", "kate", "mousepad", "xed", "pluma"];

/** The shell of the user has the name of the environment, as in WSL. */
const USUAL = "linux";
const usualShell = (): string => userInfo().shell || "/bin/bash";

/** The files of the known shells by their names. */
function knownShells(): Map<string, string> {
  let known = "";
  try {
    known = readFileSync("/etc/shells", "utf8");
  } catch {
    // Not every system has the list; the shell of the user is known all the same.
  }
  const files = known.split("\n").filter((line) => line.startsWith("/") && isProgram(line));
  return new Map(files.map((file) => [basename(file), file] as const).filter(([name]) => LINUX_SHELLS.includes(name)));
}

export const linux: Host = {
  env: "linux",
  loginVariables,
  home: homedir,
  tabProcesses: () => new MarkedProcesses(),
  commandLine,
  heldBy: async (file, timeout) => {
    const holder = await heldInLinux(file, (command, args, input) => run(command, args, { input, timeout }));
    // What the core starts for itself, for example to ask an agent for its list, has no mark of a tab.
    return holder && { ...holder, isOwn: holder.isOwn || holder.programs.some(({ pid }) => pid === process.pid) };
  },
  endTree,
  // The name of an abstract socket ends with its server, as that of a pipe in Windows: no file stays after a failure.
  channel: (name) => `\0${name}`,
  // npm puts the program itself on PATH, or a script that ends together with it by the mark of the tab.
  findProgram,
  startOf: ([program = "", ...args]) => {
    const isPath = program.includes("/");
    const command = isPath ? [program].find((file) => isAbsolute(file) && isProgram(file)) : findProgram(program);
    return command ? { command, args } : undefined;
  },
  editor: () => EDITORS.map(findProgram).find((file) => file !== undefined),
  linkFile: async (target, path) => {
    await symlink(target, path);
    return "link";
  },
  linkFolder: (target, path) => symlink(target, path),
  shells: async () => {
    const shell = (id: string, name: string): ShellInfo => ({ id, name, env: "linux" });
    const usual = basename(usualShell());
    const others = [...knownShells().keys()].filter((name) => name !== usual);
    return [shell(USUAL, usual), ...others.map((name) => shell(name, name))];
  },
  launch: async (shell, cwd, scripts, forAgent = false) => {
    const file = shell === USUAL ? usualShell() : knownShells().get(shell);
    if (!file) throw new Error(t().shell.unknown(shell));
    const values = [join(scripts, "ade.bash"), "", forAgent ? "agent" : "", t().shell.accountInside, file];
    return { file: "/bin/sh", args: ["-c", START_LOGIN_SHELL, ...values], cwd };
  },
};
