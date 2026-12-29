import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { placeFor } from "../src/main/env/installation.ts";
import { about, ELECTRON, NAME, type Platform, ROOT, TOOLS } from "./platform.ts";

const CSC = join(process.env.WINDIR ?? "C:\\Windows", "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");

function compile(out: string, args: string[]): void {
  mkdirSync(TOOLS, { recursive: true });
  execFileSync(CSC, ["/nologo", `/out:${join(TOOLS, out)}`, ...args], { stdio: ["ignore", "inherit", "inherit"] });
}

const LOCAL = process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local");

export const windows: Platform = {
  home: placeFor(join("D:\\Programs", NAME), join(LOCAL, "Programs", NAME)),
  electron: "electron.exe",
  program: `${NAME}.exe`,
  ready: () => undefined,
  /** The icon, and the name that the Task Manager shows. */
  brand: (program) => {
    const source = join(TOOLS, "donor.cs");
    mkdirSync(TOOLS, { recursive: true });
    const { version } = about;
    const facts = { Title: NAME, Product: NAME, FileVersion: `${version}.0`, InformationalVersion: version };
    const lines = Object.entries(facts).map(([key, value]) => `[assembly: Assembly${key}("${value}")]`);
    writeFileSync(
      source,
      ["using System.Reflection;", ...lines, "static class Donor { static void Main() {} }"].join("\n"),
    );
    const icon = join(ROOT, "resources", "logo", "equilibrium.ico");
    compile("donor.exe", ["/target:winexe", `/win32icon:${icon}`, source]);
    compile("windows.exe", [join(ROOT, "scripts", "windows.cs")]);
    execFileSync(join(TOOLS, "windows.exe"), ["brand", program, join(TOOLS, "donor.exe")], { stdio: "inherit" });
  },
  outOfSight: (program, args) => [join(TOOLS, "windows.exe"), ["hidden", program, ...args]],
  addShortcuts: (program, data) => {
    const args = [resolve(import.meta.dirname, "shortcut.cjs"), program, NAME, data];
    execFileSync(join(ELECTRON, "electron.exe"), args, { stdio: "inherit" });
  },
};
