import { tmpdir } from "node:os";
import { isHost } from "@shared/env";
import { t } from "@shared/texts";
import type { EnvId } from "@shared/types";
import { host, type ProgramStart } from "./host";
import { runAgent } from "./run";

export class NotInstalled extends Error {}

/**
 * Starts a program of WSL. Its PATH holds the folders of Windows as well: an agent from there would work with the paths,
 * the settings and the conversations of Windows.
 */
const OWN_IN_WSL = `found=$(command -v "$0")
case "$found" in "" | /mnt/[a-z]/*) echo "$0: command not found in this system" >&2; exit 127 ;; esac
exec "$found" "$@"`;

/** In WSL only the start itself shows it: `env` says so, or the script above. `env` speaks the language of the system. */
const AWAY_IN_WSL = /^(env: \S+: \S|\S+: command not found in this system$)/m;

export const isNotInstalled = (error: Error): boolean =>
  error instanceof NotInstalled || AWAY_IN_WSL.test(error.message);

const LOOK_MS = 30_000;
/** A code of its own: a system that does not start ends with others. */
const AWAY = 44;
const FIND_IN_WSL = `case "$(command -v "$0")" in "" | /mnt/[a-z]/*) exit ${AWAY} ;; esac`;

/** The first of the `words` is the program. `find` knows a better place for it on the host. */
export function programStart(
  env: EnvId,
  name: string,
  words: string[],
  find: () => string | undefined = () => undefined,
): ProgramStart {
  const [program = "", ...args] = words;
  if (!isHost(env)) {
    const own = program.includes("/") ? program : agentCommand(env, { command: program, name, find });
    return { command: "bash", args: ["-c", OWN_IN_WSL, own, ...args] };
  }
  const exe = find();
  const start = exe ? { command: exe, args } : host.startOf(words);
  if (!start) throw new NotInstalled(t().agents.notFound(name));
  return start;
}

/** Whether a program is there. In WSL its login shell has to look, as it does at the start of the agent. */
export async function isThere(env: EnvId, program: string, onHost: () => unknown): Promise<boolean> {
  if (isHost(env)) return onHost() !== undefined;
  const { ADE_WSL_HOME } = process.env;
  const own = ADE_WSL_HOME && !program.includes("/") ? `${ADE_WSL_HOME}/bin/${program}` : program;
  const looked = await runAgent({ env, command: "bash", args: ["-c", FIND_IN_WSL, own] }, "", LOOK_MS);
  if (looked.code === 0) return true;
  if (looked.code === AWAY) return false;
  throw new Error(looked.stderr.trim().slice(0, 300));
}

/** The version a program tells when it is asked for nothing else. */
export async function versionOf(
  env: EnvId,
  { command, args }: ProgramStart,
  vars: Record<string, string | null> = {},
): Promise<string | undefined> {
  const cwd = isHost(env) ? tmpdir() : "/";
  const { stdout } = await runAgent({ env, command, args: [...args, "--version"], cwd, vars }, "", LOOK_MS);
  return stdout.match(/\d+(?:\.\d+)+[\w.-]*/)?.[0];
}

export interface AgentProgram {
  /** What the user types in a shell. */
  command: string;
  name: string;
  /** The program on the host. */
  find(): string | undefined;
}

/** The program of an agent in the given environment. */
export function agentCommand(env: EnvId, { command, name, find }: AgentProgram): string {
  // Tests have a home folder with agents of their own, so that the user's one is never started.
  const { ADE_WSL_HOME } = process.env;
  if (!isHost(env)) return ADE_WSL_HOME ? `${ADE_WSL_HOME}/bin/${command}` : command;
  const exe = find();
  if (!exe) throw new NotInstalled(t().agents.notFound(name));
  return exe;
}
