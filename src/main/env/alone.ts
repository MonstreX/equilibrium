import { spawn } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import { homedir } from "node:os";
import { cleanEnv, type Vars } from "./exec";

interface Alone {
  vars?: Vars;
  cwd?: string;
  /** The file that gets what the program prints; without it nobody does. */
  log?: string;
  /** It has no window to show. Windows hides also the first window of a program that is started so. */
  isHidden?: boolean;
}

/** Starts a program that goes on when this one has ended. */
export function startAlone(
  file: string,
  args: string[],
  { vars, cwd, log, isHidden = false }: Alone = {},
): Promise<void> {
  const out = log === undefined ? "ignore" : openSync(log, "a");
  return new Promise<void>((resolve, reject) => {
    const child = spawn(file, args, {
      cwd: cwd ?? homedir(),
      detached: true,
      env: cleanEnv(vars),
      stdio: ["ignore", out, out],
      windowsHide: isHidden,
    });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  }).finally(() => {
    if (out !== "ignore") closeSync(out);
  });
}

/** Waits for the end of the process `$0`, a minute at most, and becomes the program. One that has ended has no `exe`. */
const AFTER = 'n=0; while [ -e "/proc/$0/exe" ] && [ $n -lt 600 ]; do sleep 0.1; n=$((n+1)); done; exec "$@"';

/** Only for Linux: starts a program with the same variables as soon as the process has ended. */
export const startAfter = (pid: number, file: string, args: string[], cwd?: string): Promise<void> =>
  startAlone("/bin/sh", ["-c", AFTER, String(pid), file, ...args], { vars: process.env, cwd });
