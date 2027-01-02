import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { distroOf, isHost, isServer, isWindows } from "@shared/env";
import { shellQuote } from "@shared/quote";
import { t } from "@shared/texts";
import type { EnvId } from "@shared/types";
import { cleanEnv, type RunOptions, type RunResult, run, type Vars } from "./exec";
import { host } from "./host";

/**
 * Arguments for `wsl.exe` that run a command with the user's full login environment
 * (nvm and similar only appear in an interactive login shell). Anything the shell's
 * startup files print is dropped, so stdout belongs to the command alone.
 */
const LOGIN_SHELL =
  'shell=$(getent passwd "$(id -u)" | cut -d: -f7); ' +
  'case "$shell" in */bash|"") exec bash -lic "$0";; esac; ' +
  'export ADE_LINE="$0"; exec "$shell" -l -i -c \'exec bash -c "$ADE_LINE"\'';

const LOGIN_IN_WSL = `exec 3>&1 1>/dev/null; ${LOGIN_SHELL}`;

const assigned = (vars: Vars): string[] =>
  Object.entries(vars).flatMap(([key, value]) => (typeof value === "string" ? [`${key}=${value}`] : []));

export function wslLoginArgs(distro: string, command: string[], cwd: string | undefined, vars: Vars = {}): string[] {
  const assignments = assigned(vars).map(shellQuote);
  const line = [
    ...(cwd ? [`cd ${shellQuote(cwd)} &&`] : []),
    "exec env",
    ...assignments,
    ...command.map(shellQuote),
    "1>&3 3>&-",
  ].join(" ");
  return ["-d", distro, "--exec", "bash", "-c", LOGIN_IN_WSL, line];
}

/**
 * The same for a program whose errors the user reads: those of the startup files are dropped as well. These files get the
 * variables, too, so that whatever they start can be found by the mark of its tab.
 */
export function wslQuietLoginArgs(distro: string, command: string[], vars: Vars = {}): string[] {
  const all = assigned(vars);
  const line = ["exec env", ...[...all, ...command].map(shellQuote), "1>&3 2>&4 3>&- 4>&-"].join(" ");
  const script = `exec 3>&1 4>&2 1>/dev/null 2>&1; ${LOGIN_SHELL}`;
  return ["-d", distro, "--exec", "env", ...all, "bash", "-c", script, line];
}

export interface SpawnRequest {
  env: EnvId;
  command: string;
  args: string[];
  /** The arguments are quoted already, as cmd needs it. */
  isQuoted?: boolean;
  cwd?: string;
  vars?: Vars;
  signal?: AbortSignal;
}

export type AgentProcess = ChildProcessWithoutNullStreams;

/** On a server only the core there starts something; a call that went the wrong way must not run it here. */
function refuseServer(env: EnvId): void {
  if (isServer(env)) throw new Error(t().machines.wrongComputer);
}

/** Starts an agent or tool in the given environment with piped stdio. */
export function spawnIn({ env, command, args, isQuoted, cwd, vars, signal }: SpawnRequest): AgentProcess {
  refuseServer(env);
  const distro = distroOf(env);
  if (distro) {
    return spawn("wsl.exe", wslLoginArgs(distro, [command, ...args], cwd, { ...vars, ...ownHome() }), {
      env: cleanEnv(),
      signal,
      windowsHide: true,
    });
  }
  return spawn(command, args, {
    ...{ cwd, env: cleanEnv(vars), signal, windowsHide: true },
    windowsVerbatimArguments: isQuoted,
  });
}

/** Starts a program with a window of its own that goes on after the app has ended. */
export function startProgram(file: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { env: cleanEnv(), detached: true, stdio: "ignore" });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

/** Runs an agent's CLI to its end and returns what it has printed. */
export function runAgent(request: Omit<SpawnRequest, "signal">, input: string, timeout: number): Promise<RunResult> {
  return new Promise((resolve) => {
    const child = spawnIn({ ...request, signal: AbortSignal.timeout(timeout) });
    const result: RunResult = { code: 1, stdout: "", stderr: "" };
    child.stdout.setEncoding("utf8").on("data", (text) => {
      result.stdout += text;
    });
    child.stderr.setEncoding("utf8").on("data", (text) => {
      result.stderr += text;
    });
    const failed = (error: Error) => {
      result.stderr ||= error.message;
    };
    child.stdin.on("error", failed);
    child.on("error", (error) => {
      failed(error);
      resolve(result);
    });
    child.on("close", (code) => resolve({ ...result, code: code ?? 1 }));
    child.stdin.end(input);
  });
}

/** A system of WSL in which tests have a home of their own. */
const ownHome = (): Vars => (process.env.ADE_WSL_HOME ? { HOME: process.env.ADE_WSL_HOME } : {});

/**
 * Runs a command that needs no login environment (reading with git, readlink, mkdir…). With `login` it gets the one of a
 * terminal inside of WSL as well; the computer itself has it already.
 */
export async function runIn(
  env: EnvId,
  command: string,
  args: string[],
  options: Omit<RunOptions, "env"> & { vars?: Vars; login?: boolean } = {},
): Promise<RunResult> {
  refuseServer(env);
  const { cwd, vars = {}, login, ...rest } = options;
  const distro = distroOf(env);
  if (!distro) return run(command, args, { ...rest, cwd, env: cleanEnv({ WSL_UTF8: "1", ...vars }) });
  if (login) return run("wsl.exe", wslQuietLoginArgs(distro, [command, ...args], { ...vars, ...ownHome() }), rest);
  const assignments = Object.entries(vars).flatMap(([key, value]) => (value ? [`${key}=${value}`] : []));
  const line = [...(assignments.length > 0 ? ["env", ...assignments] : []), command, ...args];
  return run("wsl.exe", ["-d", distro, ...(cwd ? ["--cd", cwd] : []), "--exec", ...line], rest);
}

async function readDistros(filter: string[], timeout: number): Promise<string[]> {
  // A system of WSL finds `wsl.exe` too, but its own programs do not work with the systems beside it.
  if (!isWindows(host.env)) return [];
  const { code, stdout } = await run("wsl.exe", ["-l", ...filter, "-q"], { timeout });
  if (code !== 0) return [];
  return stdout
    .replaceAll("\0", "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((name) => name && !name.startsWith("docker-desktop"));
}

/** Systems that are not running have no processes to stop and must not be started for that. */
export function runningDistros(): Promise<string[]> {
  return readDistros(["--running"], 5000);
}

let distros: { at: number; value: Promise<string[]> } | undefined;

export function listDistros(): Promise<string[]> {
  if (!distros || Date.now() - distros.at > 60_000) {
    distros = {
      at: Date.now(),
      value: readDistros([], 10_000),
    };
  }
  return distros.value;
}

const homes = new Map<EnvId, Promise<string>>();

export function homeOf(env: EnvId): Promise<string> {
  // Tests work with an empty home folder instead of the user's one.
  if (!isHost(env) && process.env.ADE_WSL_HOME) return Promise.resolve(process.env.ADE_WSL_HOME);
  let home = homes.get(env);
  if (!home) {
    home = isHost(env)
      ? Promise.resolve(host.home())
      : runIn(env, "sh", ["-c", 'printf %s "$HOME"']).then(({ code, stdout }) => {
          if (code !== 0 || !stdout) {
            homes.delete(env);
            throw new Error(t().disk.distroFailed(String(distroOf(env))));
          }
          return stdout;
        });
    homes.set(env, home);
  }
  return home;
}
