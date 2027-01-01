// Makes the small program that the shortcuts start in Windows (ADR-0018), with the compiler that Windows has.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

// The tests import this file, so it imports nothing of ours: that needs endings which TypeScript refuses there.
const ROOT = resolve(import.meta.dirname, "..");
const CSC = join(process.env.WINDIR ?? "C:\\Windows", "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");

/** Compiles a program of C# 5. */
export function compile(out: string, args: string[]): void {
  execFileSync(CSC, ["/nologo", `/out:${out}`, ...args], { stdio: ["ignore", "inherit", "inherit"] });
}

/** Puts `<name>Start.exe` into the folder, which starts `<name>.exe` beside it. Returns its file. */
export function makeStart(folder: string, { name, version }: { name: string; version: string }): string {
  const logo = join(ROOT, "resources", "logo");
  const facts = join(folder, "facts.cs");
  const values = { Title: name, Product: name, FileVersion: `${version}.0`, InformationalVersion: version };
  const lines = Object.entries(values).map(
    ([key, value]) => `[assembly: System.Reflection.Assembly${key}("${value}")]`,
  );
  mkdirSync(folder, { recursive: true });
  writeFileSync(facts, lines.join("\n"));
  const out = join(folder, `${name}Start.exe`);
  compile(out, [
    ...["/target:winexe", "/optimize", `/win32icon:${join(logo, "equilibrium.ico")}`],
    ...[`/resource:${join(logo, "equilibrium.png")},logo.png`, facts, join(ROOT, "scripts", "start.cs")],
  ]);
  return out;
}
