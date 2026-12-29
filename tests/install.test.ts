import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { controlOf } from "../scripts/deb";
import { desktopFile } from "../scripts/desktop-file";
import { ABOUT, install } from "../src/main/env/installation";

// Every installation asks PowerShell for the running programs, up to twice, and it starts slowly on a busy computer.
vi.setConfig({ testTimeout: 40_000 });

let root: string;
let target: string;

/** A folder like one that `package.ts` makes. */
function build(name: string): string {
  const folder = join(root, name);
  mkdirSync(join(folder, "resources"), { recursive: true });
  writeFileSync(join(folder, ABOUT), "{}");
  writeFileSync(join(folder, "resources", `${name}.txt`), name);
  return folder;
}
const has = (folder: string, name: string) => existsSync(join(folder, "resources", `${name}.txt`));

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "ade-unit-"));
  target = join(root, "App");
});
afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

it("installs, updates and keeps the build before", () => {
  expect(install(build("first"), target)).toBe(false);
  expect(has(target, "first")).toBe(true);
  expect(install(build("second"), target)).toBe(true);
  expect([has(target, "second"), has(target, "first")]).toEqual([true, false]);
  expect(has(`${target}.previous`, "first")).toBe(true);
  install(build("third"), target);
  expect([has(target, "third"), has(`${target}.previous`, "second"), has(`${target}.previous`, "first")]).toEqual([
    true,
    true,
    false,
  ]);
  expect(existsSync(`${target}.new`)).toBe(false);
});

it("leaves a folder alone that it has not made", () => {
  for (const folder of [target, `${target}.previous`, `${target}.new`]) {
    mkdirSync(folder);
    writeFileSync(join(folder, "own.txt"), "of the user");
    expect(() => install(build("first"), target)).toThrow("not an installation");
    expect(readFileSync(join(folder, "own.txt"), "utf8")).toBe("of the user");
    rmSync(folder, { recursive: true });
  }
  expect(() => install(build("first"), join(root, "none", "App"))).toThrow("There is no folder");
});

const isWindows = process.platform === "win32";
/** A program that takes its time, and how long. */
const [PING, WAIT] = isWindows
  ? [join(process.env.WINDIR ?? "C:\\Windows", "System32", "PING.EXE"), ["-n", "60", "127.0.0.1"]]
  : ["/usr/bin/sleep", ["60"]];

/** Runs a program that takes its time while something is done. */
async function during(program: string, cwd: string, action: () => void): Promise<void> {
  const run = spawn(program, WAIT, { cwd, stdio: "ignore", windowsHide: true });
  try {
    await once(run, "spawn");
    action();
  } finally {
    const ended = once(run, "exit");
    run.kill();
    await ended;
  }
}

it("changes nothing while a program from the folder or from the build before runs", async () => {
  install(build("first"), target);
  install(build("second"), target);
  for (const folder of [target, `${target}.previous`]) {
    const program = join(folder, "ping.exe");
    copyFileSync(PING, program);
    await during(program, root, () => {
      expect(() => install(build("third"), target)).toThrow(/close it first.*ping\.exe \d+/i);
    });
    expect([has(target, "second"), has(`${target}.previous`, "first")]).toEqual([true, true]);
    expect(existsSync(`${target}.new`)).toBe(false);
  }
  expect(install(build("third"), target)).toBe(true);
  expect([has(target, "third"), has(`${target}.previous`, "second")]).toEqual([true, true]);
});

it.runIf(!isWindows)("notices a running app also if a link leads to its folder", async () => {
  mkdirSync(join(root, "disk"));
  symlinkSync(join(root, "disk"), join(root, "link"));
  target = join(root, "link", "App");
  install(build("first"), target);
  const program = join(target, "ping.exe");
  copyFileSync(PING, program);
  await during(program, root, () => {
    expect(() => install(build("second"), target)).toThrow(/close it first.*ping\.exe \d+/i);
  });
  expect(has(target, "first")).toBe(true);
});

// Linux moves a folder also while a program works in it.
it.runIf(isWindows)("keeps both builds if the folder cannot be moved, and updates the next time", async () => {
  install(build("first"), target);
  install(build("second"), target);
  await during(PING, target, () => {
    expect(() => install(build("third"), target)).toThrow("Another program uses the folder");
  });
  expect([has(target, "second"), has(`${target}.previous`, "first")]).toEqual([true, true]);
  expect(existsSync(`${target}.old`)).toBe(false);
  expect(install(build("third"), target)).toBe(true);
  expect([has(target, "third"), has(`${target}.previous`, "second")]).toEqual([true, true]);
});

it("goes on after an update that was interrupted between two moves", () => {
  install(build("first"), target);
  renameSync(target, `${target}.old`);
  build("App");
  expect(install(build("third"), target)).toBe(true);
  expect(has(target, "third")).toBe(true);
  expect([existsSync(`${target}.old`), existsSync(`${target}.new`)]).toEqual([false, false]);
});

it("writes a file for the menu of Linux that also starts an app in a folder with an unusual name", () => {
  const lines = desktopFile("Equilibrium", '/home/me/50% "of" $x/equilibrium').split("\n");
  expect(lines).toContain('Exec="/home/me/50%% \\\\"of\\\\" \\\\$x/equilibrium"');
  expect(lines[0]).toBe("[Desktop Entry]");
  expect(lines).toContain("StartupWMClass=equilibrium");
});

it("tells the package manager of Debian what the app is and needs", () => {
  const about = {
    name: "equilibrium",
    version: "0.1.0",
    description: "One line",
    homepage: "https://a.test",
    author: "A <a@a.test>",
  };
  const text = controlOf(about, 425_000);
  // Every field is one line, and the last one ends with a line break: otherwise the file is refused.
  expect(text.endsWith("\n")).toBe(true);
  const fields = Object.fromEntries(
    text
      .trimEnd()
      .split("\n")
      .map((line) => line.split(/: (.*)/)),
  );
  expect(fields).toMatchObject({
    Package: "equilibrium",
    Version: "0.1.0",
    Architecture: "amd64",
    "Installed-Size": "425000",
  });
  expect(fields.Depends).toContain("libgtk-3-0t64 | libgtk-3-0");
});
