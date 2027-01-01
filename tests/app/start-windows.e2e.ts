import { execFileSync, spawn } from "node:child_process";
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
import { join, resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { compile, makeStart } from "../../scripts/start";

// The small program of the package that starts the app and shows a splash (ADR-0018), with a small program instead of the app. All
// windows are on a desktop that nobody sees.
vi.setConfig({ testTimeout: 40_000, hookTimeout: 60_000 });

const SCRIPTS = resolve(import.meta.dirname, "../../scripts");
const REMOVE = { recursive: true, force: true, maxRetries: 15, retryDelay: 200 };

let root: string;
let folder: string;
let log: string;

interface Change {
  at: number;
  comes: boolean;
  id: string;
  program: string;
  title: string;
}

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "ade-start-"));
  folder = join(root, "Мой ü", "My App");
  mkdirSync(folder, { recursive: true });
  // The compiler takes no letters of other languages from its command line everywhere.
  makeStart(root, { name: "Some", version: "1.2.3" });
  compile(join(root, "Some.exe"), ["/target:winexe", join(import.meta.dirname, "start-app.cs")]);
  compile(join(root, "windows.exe"), [join(SCRIPTS, "windows.cs")]);
  for (const name of ["SomeStart.exe", "Some.exe"]) renameSync(join(root, name), join(folder, name));
});
afterAll(() => rmSync(root, REMOVE));

beforeEach(() => {
  log = join(root, "log.txt");
  rmSync(log, REMOVE);
});

const started = () => (existsSync(log) ? readFileSync(log, "utf8").trimEnd().split("\n") : []);

/** What comes and goes on the screen within this time. Everything that was started is ended afterwards. */
async function watch(ms: number, app: string, line: string[]): Promise<Change[]> {
  const env = { ...process.env, STAND_IN: app, STAND_IN_LOG: log, ADE_DATA_DIR: root };
  const run = spawn(join(root, "windows.exe"), ["watch", String(ms), ...line], {
    ...{ env, stdio: ["ignore", "pipe", "inherit"], windowsHide: true },
  });
  let text = "";
  run.stdout.on("data", (data) => {
    text += data;
  });
  await new Promise((done) => run.once("close", done));
  const changes = text.split(/\r?\n/).flatMap((one) => {
    const [, at, sign, id = "", program = "", title = ""] = one.match(/^(\d+) ([+-]) (\d+) (\S+) (.*)$/) ?? [];
    return at ? [{ at: Number(at), comes: sign === "+", id, program, title }] : [];
  });
  for (const id of new Set(changes.map((change) => change.id))) {
    try {
      process.kill(Number(id));
    } catch {
      // It has ended by itself.
    }
  }
  return changes;
}

const told = (changes: Change[]) => changes.map(({ comes, program }) => `${comes ? "+" : "-"} ${program}`);

/** A file of commands: several starts on the same unseen desktop. */
function commands(...lines: string[]): string {
  const file = join(root, "starts.cmd");
  const text = ["@echo off", "chcp 65001 > nul", `cd /d "${folder}"`, ...lines].join("\r\n");
  writeFileSync(file, `${text}\r\n`);
  return file;
}
const pause = (seconds: number) => `%SystemRoot%\\System32\\PING.EXE -n ${seconds + 1} 127.0.0.1 > nul`;

it("shows a splash until the window of the app is there, and passes the arguments on", async () => {
  const changes = await watch(4000, "window 1500", [join(folder, "SomeStart.exe"), "--one", "two three", "C:\\a b\\"]);
  // The app and the end of the splash may be seen at the same moment.
  expect(told(changes).slice(0, 2)).toEqual(["+ SomeStart", "+ Some"]);
  expect(told(changes)[2]).toBe("- SomeStart");
  const [splash, app, end] = changes;
  expect(splash?.title).toBe("Some");
  expect((app?.at ?? 0) - (splash?.at ?? 0)).toBeGreaterThan(1000);
  expect((end?.at ?? 0) - (app?.at ?? 0)).toBeLessThan(1000);
  expect(started()).toHaveLength(1);
  expect(started()[0]).toMatch(/^--one\|two three\|/);
});

it("shows one splash for two clicks, and none when the app is open", async () => {
  const start = 'start "" SomeStart.exe';
  // Another way to the same folder is the same app. With a whole path, `start` would hand the output of `watch` on.
  const link = join(root, "link");
  symlinkSync(folder, link, "junction");
  const linked = [`cd /d "${link}"`, `${start} linked`];
  const changes = await watch(10_000, "window 1500", [
    commands(start, start, pause(4), `${start} again`, pause(1), ...linked),
  ]);
  expect(told(changes).filter((one) => one === "+ SomeStart")).toHaveLength(1);
  // The app itself knows what to do with another start of it.
  expect(started()).toEqual(["", "again", "linked"]);
});

it("is dark with every theme", () => {
  const look = join(root, "look.exe");
  const logo = `/resource:${resolve(SCRIPTS, "../resources/logo/equilibrium.png")},logo.png`;
  compile(look, ["/main:Look", logo, join(import.meta.dirname, "start-look.cs"), join(SCRIPTS, "start.cs")]);
  const colors = () => execFileSync(look, { env: { ...process.env, ADE_DATA_DIR: root }, encoding: "utf8" }).trim();
  expect(colors()).toBe("#16181D #D7DAE0");
  // A build of one day has left the colours of a light theme there.
  writeFileSync(join(root, "splash.txt"), "#ffffff #1f2430");
  expect(colors()).toBe("#16181D #D7DAE0");
});

it("goes away when the app ends without a window", async () => {
  const changes = await watch(4000, "end 700", [join(folder, "SomeStart.exe")]);
  expect(told(changes)).toEqual(["+ SomeStart", "- SomeStart"]);
});

it("says why if there is no app", async () => {
  const alone = join(root, "alone");
  mkdirSync(alone);
  copyFileSync(join(folder, "SomeStart.exe"), join(alone, "SomeStart.exe"));
  const changes = await watch(3000, "end 0", [join(alone, "SomeStart.exe")]);
  // The splash, and the message that takes its place, maybe at the same moment.
  expect(told(changes).sort()).toEqual(["+ SomeStart", "+ SomeStart", "- SomeStart"]);
  expect(started()).toEqual([]);
});
