import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { placeFor } from "../src/main/env/installation.ts";
import { about, ELECTRON, NAME, type Platform, ROOT, TOOLS } from "./platform.ts";
import { compile, makeStart } from "./start.ts";

const LOCAL = process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local");

export const windows: Platform = {
  home: placeFor(join("D:\\Programs", NAME), join(LOCAL, "Programs", NAME)),
  electron: "electron.exe",
  program: `${NAME}.exe`,
  ready: () => undefined,
  /** The icon, and the name that the Task Manager shows. The small program for the start has them, too, and gets beside it. */
  brand: (program) => {
    mkdirSync(TOOLS, { recursive: true });
    const start = makeStart(TOOLS, { name: NAME, version: about.version });
    compile(join(TOOLS, "windows.exe"), [join(ROOT, "scripts", "windows.cs")]);
    execFileSync(join(TOOLS, "windows.exe"), ["brand", program, start], { stdio: "inherit" });
    copyFileSync(start, join(dirname(program), basename(start)));
  },
  outOfSight: (program, args) => [join(TOOLS, "windows.exe"), ["hidden", program, ...args]],
  addShortcuts: (program, data) => {
    const start = join(dirname(program), `${NAME}Start.exe`);
    const args = [resolve(import.meta.dirname, "shortcut.cjs"), start, NAME, data];
    execFileSync(join(ELECTRON, "electron.exe"), args, { stdio: "inherit" });
  },
};
