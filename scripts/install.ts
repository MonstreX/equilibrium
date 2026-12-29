import { execFileSync } from "node:child_process";
import { cpSync, existsSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

/** Describes the build; its presence also says that a folder is an installation of this app. */
export const ABOUT = "build.json";

/** An app that is already installed in the first place is updated there, also after an interrupted update; a new one goes to the programs of the user. */
export const homeOf = (before: string, usual: string) => 
  [before, `${before}.previous`, `${before}.new`].some((folder) => existsSync(join(folder, ABOUT))) ? before : usual;

const ATTEMPTS = 20;
const AGAIN = { recursive: true, force: true, maxRetries: 10, retryDelay: 200 };

const wait = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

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
  const out = execFileSync("powershell.exe", ["-NoProfile", "-Command", script], { env, encoding: "utf8" });
  const lines = out.split(/\r?\n/).filter(Boolean);
  return lines.map((line) => ({ id: Number.parseInt(line, 10), name: line.slice(line.indexOf(" ") + 1) }));
}

/** The description goes last: what an interrupted deletion leaves is still known as ours. */
function discard(folder: string): void {
  if (!existsSync(folder)) return;
  for (const name of readdirSync(folder)) if (name !== ABOUT) rmSync(join(folder, name), AGAIN);
  rmSync(folder, AGAIN);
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
    throw new Error(`${reason} The installed builds have stayed as they were.`, { cause: error });
  }
}

/**
 * Puts the build into the folder, and the one that was there beside it, into `<folder>.previous`. The projects and
 * settings of the user are not there and stay as they are. Returns whether the app was installed there before.
 */
export function install(build: string, to: string): boolean {
  const target = resolve(to);
  const [fresh, previous, old] = [`${target}.new`, `${target}.previous`, `${target}.old`];
  const all = [target, fresh, previous, old];
  if (!existsSync(dirname(target))) throw new Error(`There is no folder ${dirname(target)}`);
  // Only what an installation has made is ever replaced or removed.
  for (const folder of all) {
    if (existsSync(folder) && !existsSync(join(folder, ABOUT))) {
      throw new Error(`${folder} is not an installation of the app, nothing has been changed`);
    }
  }
  const refuseIfOpen = () => {
    const open = runningFrom(all).map(({ name, id }) => `${name} ${id}`);
    if (open.length > 0) throw new Error(`The app is open, close it first. It runs as: ${open.join(", ")}`);
  };
  refuseIfOpen();
  // Left by an interrupted update.
  if (existsSync(old) && !existsSync(previous)) rename(old, previous);
  discard(old);
  discard(fresh);
  // The description comes first: an unfinished copy is known as one of ours the next time.
  cpSync(join(build, ABOUT), join(fresh, ABOUT));
  cpSync(build, fresh, { recursive: true });
  const isUpdate = existsSync(target);
  // The copying has taken its time.
  refuseIfOpen();
  const steps: [string, string][] = [[fresh, target]];
  if (isUpdate) steps.unshift([target, previous]);
  if (isUpdate && existsSync(previous)) steps.unshift([previous, old]);
  move(steps);
  discard(old);
  return isUpdate;
}
