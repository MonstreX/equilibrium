import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { makeSetup } from "../../scripts/setup";
import { ABOUT, makeRoom } from "../../src/main/env/installation";
import { READY, swap } from "../../src/main/update/swap";
import { en } from "../../src/shared/texts/en";
import { ru } from "../../src/shared/texts/ru";

// The installer itself, with a small program instead of the app and under a name of its own: that of the user is never touched.
vi.setConfig({ testTimeout: 90_000, hookTimeout: 180_000 });

const NAME = `Equilibrium Test ${process.pid}`;
const PROGRAM = "Equilibrium.exe";
/** What the shortcuts start: it shows that the app is on its way. */
const START = "EquilibriumStart.exe";
const SYSTEM = join(process.env.WINDIR ?? "C:\\Windows", "System32");
const ROAMING = process.env.APPDATA ?? join(homedir(), "AppData", "Roaming");
const LOCAL = process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local");
const MENU = join(ROAMING, "Microsoft", "Windows", "Start Menu", "Programs", `${NAME}.lnk`);
const DATA = join(ROAMING, NAME);
const OWN = join(LOCAL, `${NAME} Setup`);
const KEY = `Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${NAME}`;
const REMOVE = { recursive: true, force: true, maxRetries: 10, retryDelay: 200 };
const EVERYBODY = "*S-1-1-0";

let made: string;
let root: string;
let target: string;

const setupOf = (version: string) => join(made, `setup-${version}.exe`);

async function make(version: string): Promise<void> {
  const build = join(made, version);
  mkdirSync(join(build, "resources", "deep"), { recursive: true });
  for (const file of [PROGRAM, START]) copyFileSync(join(SYSTEM, "PING.EXE"), join(build, file));
  writeFileSync(join(build, ABOUT), JSON.stringify({ version }));
  writeFileSync(join(build, "resources", `${version}.txt`), version);
  // Only the one in the folder of the app describes the build.
  writeFileSync(join(build, "resources", "deep", ABOUT), "of a library");
  writeFileSync(join(build, "resources", "deep", "файл ü.txt"), version);
  const facts = { publisher: "Nobody", page: "https://example.org", texts: { English: en.setup, Russian: ru.setup } };
  await makeSetup({ ...{ name: NAME, program: PROGRAM, version, build, out: setupOf(version) }, ...facts });
}

const powershell = (script: string, vars = {}) =>
  execFileSync("powershell.exe", ["-NoProfile", "-Command", script], {
    ...{ env: { ...process.env, ...vars }, encoding: "utf8", windowsHide: true },
  }).trim();

/** The entry in the list of apps, or null. Asked as JSON in plain letters: the console does not know all of them. */
function entry(): Record<string, unknown> | null {
  const script =
    "$e = Get-ItemProperty -LiteralPath $env:KEY -ErrorAction SilentlyContinue; " +
    "if ($e) { [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($e | ConvertTo-Json))) }; exit 0";
  const answer = powershell(script, { KEY: `HKCU:\\${KEY}` });
  return answer ? JSON.parse(Buffer.from(answer, "base64").toString("utf8")) : null;
}

/** Runs a program of NSIS without its window. It wants the folder as the last argument, without quotes. */
async function silently(file: string, folder?: string): Promise<number | null> {
  const args = ["/S", ...(folder ? [`/D=${folder}`] : [])];
  const [code] = await once(spawn(file, args, { windowsVerbatimArguments: true, stdio: "ignore" }), "exit");
  return code;
}

/** Without `_?=` the uninstaller goes on as a copy of itself, and nobody learns how it ends. */
async function uninstall(...more: string[]): Promise<number | null> {
  const args = ["/S", ...more, `_?=${OWN}`];
  const file = join(OWN, "uninstall.exe");
  const [code] = await once(spawn(file, args, { windowsVerbatimArguments: true, stdio: "ignore" }), "exit");
  return code;
}

function lead(shortcut: string, program: string): void {
  const script =
    "$ErrorActionPreference = 'Stop'; $s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:LINK); $s.TargetPath = $env:OTHER; $s.Save()";
  powershell(script, { LINK: shortcut, OTHER: program });
}

const icacls = (...args: string[]) => execFileSync(join(SYSTEM, "icacls.exe"), args, { stdio: "ignore" });
const has = (folder: string, version: string) => existsSync(join(folder, "resources", `${version}.txt`));
const besides = () => readdirSync(join(root, "Мой ü 名")).sort();

function clean(): void {
  const script = "if (Test-Path -LiteralPath $env:KEY) { Remove-Item -LiteralPath $env:KEY -Recurse }";
  powershell(script, { KEY: `HKCU:\\${KEY}` });
  // The last one is where NSIS goes if it does not like the folder it was given.
  for (const place of [MENU, OWN, DATA, `${DATA}.deleted`, join(LOCAL, "Programs", NAME)]) rmSync(place, REMOVE);
}

beforeAll(async () => {
  made = mkdtempSync(join(tmpdir(), "ade-setup-"));
  await make("1.0.0");
  await make("1.1.0");
});
afterAll(() => rmSync(made, REMOVE));

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "ade-setup-"));
  target = join(root, "Мой ü 名", "My App");
  mkdirSync(join(root, "Мой ü 名"));
});
afterEach(() => {
  clean();
  rmSync(root, REMOVE);
});

it("installs the app, tells Windows of it and removes both again", async () => {
  // An empty folder that the user has made for it is no obstacle.
  mkdirSync(target);
  expect(await silently(setupOf("1.0.0"), target)).toBe(0);
  expect(besides()).toEqual(["My App"]);
  expect(JSON.parse(readFileSync(join(target, ABOUT), "utf8"))).toEqual({ version: "1.0.0" });
  expect(readFileSync(join(target, "resources", "deep", "файл ü.txt"), "utf8")).toBe("1.0.0");
  expect(readFileSync(join(target, "resources", "deep", ABOUT), "utf8")).toBe("of a library");
  expect(entry()).toMatchObject({
    ...{ DisplayName: NAME, DisplayVersion: "1.0.0", InstallLocation: target, Publisher: "Nobody" },
    UninstallString: `"${join(OWN, "uninstall.exe")}"`,
  });
  // Windows shows notifications only of an app whose shortcut has its id.
  const ask =
    "$place = (New-Object -ComObject Shell.Application).NameSpace((Split-Path $env:LINK)); " +
    "$file = $place.ParseName((Split-Path $env:LINK -Leaf)); $link = $file.GetLink; " +
    "$file.ExtendedProperty('System.AppUserModel.ID'); $link.Path -eq $env:PROGRAM; $link.WorkingDirectory -eq (Split-Path (Split-Path $env:PROGRAM))";
  const answer = powershell(ask, { LINK: MENU, PROGRAM: join(target, START) });
  expect(answer.split(/\r?\n/)).toEqual([NAME, "True", "True"]);

  mkdirSync(DATA);
  expect(await uninstall()).toBe(0);
  expect([besides(), entry(), existsSync(MENU), existsSync(DATA)]).toEqual([[], null, false, true]);
});

it("takes the place of an older version and goes with the app through its updates", async () => {
  await silently(setupOf("1.0.0"), target);
  // Without a word about the folder: it knows the one it has used.
  expect(await silently(setupOf("1.1.0"))).toBe(0);
  expect([has(target, "1.1.0"), has(target, "1.0.0"), has(`${target}.previous`, "1.0.0")]).toEqual([true, false, true]);
  expect(entry()).toMatchObject({ DisplayVersion: "1.1.0", InstallLocation: target });
  expect(besides()).toEqual(["My App", "My App.previous"]);
  // An older one does not get in its place by mistake, whatever the list of Windows says.
  const older = "Set-ItemProperty -LiteralPath $env:KEY -Name DisplayVersion -Value 0.9.0";
  powershell(older, { KEY: `HKCU:\\${KEY}` });
  expect(await silently(setupOf("1.0.0"))).toBe(5);
  expect(has(target, "1.1.0")).toBe(true);

  // As the app updates itself: the folder is exchanged as a whole.
  writeFileSync(join(makeRoom(target), ABOUT), JSON.stringify({ version: "1.2.0" }));
  writeFileSync(join(root, READY), "this one");
  await swap({ target, name: PROGRAM, data: root, token: "this one", args: null });
  expect(entry()).toMatchObject({ DisplayVersion: "1.2.0", InstallLocation: target });
  expect(await uninstall()).toBe(0);
  expect([besides(), entry()]).toEqual([[], null]);
});

it("leaves an open app, folders of others and what is behind a link alone", async () => {
  mkdirSync(target);
  writeFileSync(join(target, "own.txt"), "of the user");
  expect(await silently(setupOf("1.0.0"), target)).toBe(3);
  expect([besides(), readdirSync(target), entry()]).toEqual([["My App"], ["own.txt"], null]);
  rmSync(join(target, "own.txt"));
  // A place where the user may not write.
  const locked = join(root, "locked");
  mkdirSync(locked);
  icacls(locked, "/deny", `${EVERYBODY}:(AD,WD)`);
  expect(await silently(setupOf("1.0.0"), join(locked, "App"))).toBe(3);
  icacls(locked, "/remove:d", EVERYBODY);
  expect([readdirSync(locked), entry()]).toEqual([[], null]);

  await silently(setupOf("1.0.0"), target);
  // The open app has its next version ready, for its own end.
  writeFileSync(join(makeRoom(target), ABOUT), JSON.stringify({ version: "1.0.1" }));
  const open = spawn(join(target, PROGRAM), ["-n", "60", "127.0.0.1"], { stdio: "ignore", windowsHide: true });
  try {
    await once(open, "spawn");
    expect(await silently(setupOf("1.1.0"))).toBe(2);
    expect(await uninstall()).toBe(2);
    expect([has(target, "1.0.0"), entry()?.DisplayVersion]).toEqual([true, "1.0.0"]);
    expect(besides()).toEqual(["My App", "My App.new"]);
    expect(readFileSync(join(`${target}.new`, ABOUT), "utf8")).toBe('{"version":"1.0.1"}');
  } finally {
    open.kill();
    await once(open, "exit");
  }

  // Another program works in the folder: the app is not open, but its folder cannot be moved.
  await silently(setupOf("1.1.0"));
  const inside = spawn(join(SYSTEM, "PING.EXE"), ["-n", "60", "127.0.0.1"], { cwd: target, stdio: "ignore" });
  try {
    await once(inside, "spawn");
    expect(await silently(setupOf("1.1.0"))).toBe(2);
    expect(await uninstall()).toBe(2);
    expect([has(target, "1.1.0"), has(`${target}.previous`, "1.0.0")]).toEqual([true, true]);
    expect([besides(), existsSync(MENU)]).toEqual([["My App", "My App.previous"], true]);
  } finally {
    inside.kill();
    await once(inside, "exit");
  }

  // Something of the user that a folder of the app only leads to.
  const own = join(root, "own");
  mkdirSync(own);
  writeFileSync(join(own, "work.txt"), "of the user");
  symlinkSync(own, join(target, "resources", "link"), "junction");
  // A folder with the name of the build before that is not ours.
  rmSync(`${target}.previous`, REMOVE);
  mkdirSync(`${target}.previous`);
  writeFileSync(join(`${target}.previous`, "own.txt"), "of the user");
  expect(await silently(setupOf("1.1.0"))).toBe(3);
  expect(await uninstall()).toBe(0);
  expect([readdirSync(own), besides(), entry()]).toEqual([["work.txt"], ["My App.previous"], null]);
});

it("deletes the projects and settings only at a word, and all or nothing", async () => {
  await silently(setupOf("1.0.0"), target);
  const own = join(root, "own");
  mkdirSync(own);
  writeFileSync(join(own, "work.txt"), "of the user");
  mkdirSync(join(DATA, "drafts"), { recursive: true });
  writeFileSync(join(DATA, "state.json"), "{}");
  symlinkSync(own, join(DATA, "link"), "junction");
  // Another copy of the app works with them.
  const inside = spawn(join(SYSTEM, "PING.EXE"), ["-n", "60", "127.0.0.1"], { cwd: DATA, stdio: "ignore" });
  try {
    await once(inside, "spawn");
    expect(await uninstall("/DATA")).toBe(2);
    expect([readdirSync(DATA).sort(), has(target, "1.0.0")]).toEqual([["drafts", "link", "state.json"], true]);
  } finally {
    inside.kill();
    await once(inside, "exit");
  }

  // A file that cannot be deleted: the entry stays for another try, and the rest is still known as that of the app.
  const [deep, file] = [join("resources", "deep"), join("resources", "deep", "файл ü.txt")];
  icacls(join(target, deep), "/deny", `${EVERYBODY}:(DC)`);
  icacls(join(target, file), "/deny", `${EVERYBODY}:(DE)`);
  // Another copy has taken the shortcut over.
  lead(MENU, join(SYSTEM, "PING.EXE"));
  expect(await uninstall("/DATA")).toBe(4);
  expect([besides(), existsSync(DATA), entry() !== null]).toEqual([["My App.old"], false, true]);
  expect(existsSync(join(`${target}.old`, ABOUT))).toBe(true);
  icacls(join(`${target}.old`, file), "/remove:d", EVERYBODY);
  icacls(join(`${target}.old`, deep), "/remove:d", EVERYBODY);

  expect(await uninstall("/DATA")).toBe(0);
  expect([besides(), entry(), readdirSync(own)]).toEqual([[], null, ["work.txt"]]);
  expect([existsSync(MENU), existsSync(`${DATA}.deleted`)]).toEqual([true, false]);
});

it("is not stopped by empty folders beside the app, and tells of one that is not its own", async () => {
  await silently(setupOf("1.0.0"), target);
  mkdirSync(`${target}.previous`);
  mkdirSync(`${target}.old`);
  expect(await silently(setupOf("1.0.0"))).toBe(0);
  expect(besides()).toEqual(["My App", "My App.previous"]);

  // The user has gone back to the version before.
  const before = spawn(join(`${target}.previous`, PROGRAM), ["-n", "60", "127.0.0.1"], { stdio: "ignore" });
  try {
    await once(before, "spawn");
    expect([await silently(setupOf("1.1.0")), await uninstall()]).toEqual([2, 2]);
    expect([has(target, "1.0.0"), has(`${target}.previous`, "1.0.0")]).toEqual([true, true]);
  } finally {
    before.kill();
    await once(before, "exit");
  }

  mkdirSync(`${target}.old`);
  writeFileSync(join(`${target}.old`, "own.txt"), "of the user");
  expect(await uninstall()).toBe(3);
  expect(besides()).toEqual(["My App", "My App.old", "My App.previous"]);
  rmSync(join(`${target}.old`, "own.txt"));
  expect(await uninstall()).toBe(0);
  expect([besides(), entry()]).toEqual([[], null]);
});

it("also removes a shortcut that starts the app itself, as those from before the splash do", async () => {
  // The helper for shortcuts knows only the letters of its code page.
  const plain = join(root, "App");
  expect(await silently(setupOf("1.0.0"), plain)).toBe(0);
  lead(MENU, join(plain, PROGRAM));
  expect(await uninstall()).toBe(0);
  expect([existsSync(plain), existsSync(MENU)]).toEqual([false, false]);
});

it("deletes only the link where a folder of the app is one itself", async () => {
  await silently(setupOf("1.0.0"), target);
  const own = join(root, "own");
  mkdirSync(own);
  writeFileSync(join(own, ABOUT), "{}");
  writeFileSync(join(own, "work.txt"), "of the user");
  symlinkSync(own, `${target}.previous`, "junction");
  symlinkSync(own, DATA, "junction");
  expect(await uninstall("/DATA")).toBe(0);
  expect([besides(), existsSync(DATA), entry()]).toEqual([[], false, null]);
  expect([readdirSync(own).sort(), readFileSync(join(own, ABOUT), "utf8")]).toEqual([[ABOUT, "work.txt"], "{}"]);
});
