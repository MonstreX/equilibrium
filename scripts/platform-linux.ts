import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { desktopFile, idOf } from "./desktop-file.ts";
import { NAME, type Platform } from "./platform.ts";

const SCREEN = "/usr/bin/xvfb-run";
const DATA = process.env.XDG_DATA_HOME || join(homedir(), ".local", "share");

export const linux: Platform = {
  home: join(DATA, NAME, "app"),
  electron: "electron",
  program: idOf(NAME),
  ready: () => {
    if (!existsSync(SCREEN)) throw new Error("To try the new build out of sight, install the package xvfb");
  },
  // The icon and the name are in the file for the menu.
  brand: () => undefined,
  // A screen in memory: without any screen Electron itself fails as soon as it opens a window.
  outOfSight: (program, args) => [SCREEN, ["-a", program, ...args, "--ozone-platform=x11"]],
  addShortcuts: (program) => {
    const menu = join(DATA, "applications");
    mkdirSync(menu, { recursive: true });
    writeFileSync(join(menu, `${idOf(NAME)}.desktop`), desktopFile(NAME, program));
  },
};
