import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

export const ROOT = resolve(import.meta.dirname, "..");
export const about = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
export const NAME: string = about.productName;
export const TOOLS = join(ROOT, "dist", "tools");
export const ELECTRON = join(ROOT, "node_modules", "electron", "dist");

/** What the package has of its own in Windows and in Linux. */
export interface Platform {
  /** Where the app of the user is installed. */
  home: string;
  /** The program in the folder of Electron, and its name in that of the app. */
  electron: string;
  program: string;
  /** Fails if something is missing on this computer that the package needs. */
  ready(): void;
  /** Gives the program the icon and the name of the app. */
  brand(program: string): void;
  /** How it is started without a window that anybody sees: the file and its arguments. */
  outOfSight(program: string, args: string[]): [file: string, args: string[]];
  /** `data` is an empty folder for what this needs. */
  addShortcuts(program: string, data: string): void;
}
