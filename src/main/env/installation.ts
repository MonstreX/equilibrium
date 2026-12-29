import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { readdir, rm } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";

// The scripts of the package use this file as it is, without a build: it may import nothing but parts of Node.

/** Describes the build; its presence also says that a folder is an installation of this app. */
export const ABOUT = "build.json";

/** An app that is already installed in the first place is updated there, also after an interrupted update; a new one goes to the programs of the user. */
export const placeFor = (before: string, usual: string) =>
  [before, `${before}.previous`, `${before}.new`].some((folder) => existsSync(join(folder, ABOUT))) ? before : usual;

const ATTEMPTS = 20;
const AGAIN = { recursive: true, force: true, maxRetries: 10, retryDelay: 200 };

const wait = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * `foreign`: a folder in the way is not ours. `open`: the app still runs. `held`: another program uses the folder.
 * `missing`: there is nothing to install, or nowhere.
 */
export type Obstacle = "foreign" | "open" | "held" | "missing";

/** Nothing has been changed, or it has been put back. */
export class InstallationError extends Error {
  readonly obstacle: Obstacle;

  constructor(obstacle: Obstacle, message: string, options?: ErrorOptions) {
    super(message, options);
    this.obstacle = obstacle;
  }
}

/** Another program, such as an antivirus, may hold a new file for a moment. */
function rename(from: string, to: string): void {
  for (let attempt = 1; ; attempt++) {
    try {
      renameSync(from, to);
      return;
    } catch (error) {
      if (attempt === ATTEMPTS) throw error;
      wait(250);
    }
  }
}

interface Running {
  name: string;
  id: number;
}

/** Linux tells the file of every process of the user. It says so if an update has put another file in its place. */
function runningOnLinux(folders: string[]): Running[] {
  // The system tells the place itself, not the links that lead there.
  const places = folders.filter((folder) => existsSync(folder)).map((folder) => `${realpathSync(folder)}/`);
  return readdirSync("/proc").flatMap((id) => {
    if (!/^\d+$/.test(id)) return [];
    try {
      const file = readlinkSync(`/proc/${id}/exe`).replace(/ \(deleted\)$/, "");
      const isOurs = places.some((place) => file.startsWith(place));
      return isOurs ? [{ id: Number(id), name: basename(file) }] : [];
    } catch {
      // It has ended meanwhile, or it belongs to somebody else.
      return [];
    }
  });
}

/** The programs that have been started from these folders and still run. */
export function runningFrom(folders: string[]): Running[] {
  if (process.platform !== "win32") return runningOnLinux(folders);
  const script =
    "$folders = $env:FOLDERS -split '\\|'; Get-CimInstance Win32_Process | Where-Object { $path = $_.ExecutablePath; " +
    "$path -and ($folders | Where-Object { $path.StartsWith($_, 'OrdinalIgnoreCase') }) } | " +
    'ForEach-Object { "$($_.ProcessId) $($_.Name)" }';
  const env = { ...process.env, FOLDERS: folders.map((folder) => `${resolve(folder)}\\`).join("|") };
  // Without `windowsHide` a program that has no console itself would show one for a moment.
  const options = { env, encoding: "utf8", windowsHide: true } as const;
  const out = execFileSync("powershell.exe", ["-NoProfile", "-Command", script], options);
  const lines = out.split(/\r?\n/).filter(Boolean);
  return lines.map((line) => ({ id: Number.parseInt(line, 10), name: line.slice(line.indexOf(" ") + 1) }));
}

/** The description goes last: what an interrupted deletion leaves is still known as ours. */
function discard(folder: string): void {
  if (!existsSync(folder)) return;
  for (const name of readdirSync(folder)) if (name !== ABOUT) rmSync(join(folder, name), AGAIN);
  rmSync(folder, AGAIN);
}

/** What stands in the description until the build is whole. */
const UNFINISHED = '{"unfinished":true}';

/** Whether there is a whole build in the folder. */
function isFinished(folder: string): boolean {
  try {
    return readFileSync(join(folder, ABOUT), "utf8") !== UNFINISHED;
  } catch {
    return false;
  }
}

/** Moves the folders one after another. If one cannot be moved, those before it go back. */
function move(steps: [from: string, to: string][]): void {
  const done: [from: string, to: string][] = [];
  try {
    for (const [from, to] of steps) {
      rename(from, to);
      done.unshift([from, to]);
    }
  } catch (error) {
    for (const [from, to] of done) rename(to, from);
    const reason = "Another program uses the folder of the app, such as a terminal that is open in it. Close it first.";
    throw new InstallationError("held", `${reason} The installed builds have stayed as they were.`, { cause: error });
  }
}

/** The folder of the app and those beside it that an installation uses. */
function placesOf(to: string) {
  const target = resolve(to);
  return { target, fresh: `${target}.new`, previous: `${target}.previous`, old: `${target}.old` };
}

/** Only what an installation has made is ever replaced or removed. */
function refuseForeign(folders: string[]): void {
  for (const folder of folders) {
    if (existsSync(folder) && !existsSync(join(folder, ABOUT))) {
      const message = `${folder} is not an installation of the app, nothing has been changed`;
      throw new InstallationError("foreign", message);
    }
  }
}

function refuseIfOpen(folders: string[]): void {
  const open = runningFrom(folders).map(({ name, id }) => `${name} ${id}`);
  if (open.length === 0) return;
  throw new InstallationError("open", `The app is open, close it first. It runs as: ${open.join(", ")}`);
}

/**
 * Makes an empty folder beside that of the app for the next build, and returns it. The app may be open meanwhile. What an
 * interrupted update has left there is put in order.
 */
export function makeRoom(to: string): string {
  const { target, fresh, previous, old } = placesOf(to);
  if (!existsSync(dirname(target))) throw new InstallationError("missing", `There is no folder ${dirname(target)}`);
  refuseForeign([target, fresh, previous, old]);
  if (existsSync(old) && !existsSync(previous)) rename(old, previous);
  discard(old);
  discard(fresh);
  mkdirSync(fresh);
  // The description comes first: an unfinished copy is known as one of ours the next time.
  writeFileSync(join(fresh, ABOUT), UNFINISHED);
  return fresh;
}

/** The folder for the next build beside that of the app. */
export const roomOf = (to: string): string => placesOf(to).fresh;

/** Removes the next build again, in the order of `discard`, but not a folder of somebody else. */
export async function clearRoom(to: string): Promise<void> {
  const fresh = roomOf(to);
  if (!existsSync(join(fresh, ABOUT))) return;
  const options = { recursive: true, force: true, maxRetries: 5 };
  for (const name of await readdir(fresh)) if (name !== ABOUT) await rm(join(fresh, name), options);
  await rm(fresh, options);
}

/**
 * Puts the build from `<folder>.new` into the folder, and the one that was there beside it, into `<folder>.previous`.
 * Refuses while the app is open. Returns whether the app was installed there before.
 */
export function exchange(to: string): boolean {
  const { target, fresh, previous, old } = placesOf(to);
  const all = [target, fresh, previous, old];
  refuseForeign(all);
  if (!isFinished(fresh)) throw new InstallationError("missing", `There is no new build in ${fresh}`);
  const isUpdate = existsSync(target);
  refuseIfOpen(all);
  const steps: [string, string][] = [[fresh, target]];
  if (isUpdate) steps.unshift([target, previous]);
  if (isUpdate && existsSync(previous)) steps.unshift([previous, old]);
  move(steps);
  discard(old);
  return isUpdate;
}

/** Not `cpSync`: that of Node 22 in Windows spoils letters outside of ASCII in the paths, and says nothing. */
function copyInto(from: string, to: string, last?: string): void {
  // The sorting puts `last` behind the others.
  const entries = readdirSync(from, { withFileTypes: true }).sort(
    (one, two) => +(one.name === last) - +(two.name === last),
  );
  for (const entry of entries) {
    const [source, copy] = [join(from, entry.name), join(to, entry.name)];
    if (entry.isDirectory()) {
      mkdirSync(copy);
      copyInto(source, copy);
    } else if (entry.isSymbolicLink()) symlinkSync(readlinkSync(source), copy);
    else copyFileSync(source, copy);
  }
}

/**
 * Installs a build, or updates the installed one. The projects and settings of the user are not there and stay as they are.
 * Returns whether the app was installed there before.
 */
export function install(build: string, to: string): boolean {
  const { target, fresh, previous, old } = placesOf(to);
  const all = [target, fresh, previous, old];
  refuseForeign(all);
  // It is asked again after the copying, which takes its time.
  refuseIfOpen(all);
  copyInto(build, makeRoom(target), ABOUT);
  return exchange(target);
}
