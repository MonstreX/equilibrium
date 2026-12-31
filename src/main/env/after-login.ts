import { userInfo } from "node:os";
import { run } from "./exec";

const ANSWER_MS = 3000;

async function told(file: string, args: string[]): Promise<string> {
  const { code, stdout } = await run(file, args, { timeout: ANSWER_MS });
  return code === 0 ? stdout.trim() : "";
}

const LOGIN = ["org.freedesktop.login1", "/org/freedesktop/login1", "org.freedesktop.login1.Manager"];
/** Makes a program one of the user and not of this login. It goes on after the last login only with "lingering". */
const APART = ["systemd-run", "--user", "--scope", "--quiet"] as const;

export interface AfterLogin {
  /** The system ends a program that is started now together with the login. */
  ends: boolean;
  /** What stands before the command of a program that has to go on. */
  before: readonly string[];
}

/** Some systems end everything a user has started as soon as they log out (`KillUserProcesses` of systemd). */
export async function afterLogin(): Promise<AfterLogin> {
  const [kills, lingers] = await Promise.all([
    told("busctl", ["get-property", ...LOGIN, "KillUserProcesses"]),
    told("loginctl", ["show-user", userInfo().username, "--property=Linger", "--value"]),
  ]);
  // By default `root` is left alone.
  if (kills !== "b true" || process.getuid?.() === 0) return { ends: false, before: [] };
  const [program, ...args] = APART;
  const works = lingers === "yes" && (await run(program, [...args, "true"], { timeout: ANSWER_MS })).code === 0;
  return { ends: !works, before: works ? APART : [] };
}
