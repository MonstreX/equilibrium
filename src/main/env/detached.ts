import { type ChildProcess as Child, spawn } from "node:child_process";
import { closeSync, openSync, renameSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { t } from "@shared/texts";
import { host } from "./host";

export type ChildProcess = Child;

const LOG_LIMIT = 1_000_000;
const GONE_MS = 5000;

/**
 * The log of the last run stays; a long one makes room for the next and is kept once. Nothing here may stop the start:
 * `null` if there can be no log.
 */
function openLog(file: string): number | null {
  try {
    if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) > LOG_LIMIT) renameSync(file, `${file}.old`);
  } catch (error) {
    console.error(error);
  }
  try {
    return openSync(file, "a");
  } catch (error) {
    console.error(error);
    return null;
  }
}

/**
 * Starts a script of the app as a program of its own that goes on when the app has ended, also by a failure. `before`: a
 * program that becomes this one, see `afterLogin`.
 */
export function spawnDetached(
  script: string,
  args: string[],
  logFile: string,
  before: readonly string[] = [],
): ChildProcess {
  const log = openLog(logFile);
  const [program = process.execPath, ...rest] = [...before, process.execPath, script, ...args];
  try {
    const child = spawn(program, rest, {
      cwd: homedir(),
      detached: true,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      stdio: ["ignore", log ?? "ignore", log ?? "ignore"],
      windowsHide: true,
    });
    child.unref();
    return child;
  } finally {
    if (log !== null) closeSync(log);
  }
}

function runs(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Ends a process of `spawnDetached` by force and waits until it is gone. `argument` is one of those it was started with:
 * the system gives the number of an ended process to a new one, and that may be any program of the user. Fails if the
 * process cannot be checked or does not go away.
 */
export async function endDetached(pid: number, argument: string): Promise<void> {
  const line = await host.commandLine(pid);
  if (!line?.toLowerCase().includes(argument.toLowerCase())) return;
  try {
    process.kill(pid, "SIGKILL");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
  const end = Date.now() + GONE_MS;
  while (runs(pid)) {
    if (Date.now() > end) throw new Error(t().background.processStays(pid));
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
