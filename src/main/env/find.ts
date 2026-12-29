import { isHost } from "@shared/env";
import { t } from "@shared/texts";
import type { EnvId } from "@shared/types";
import { host, type ProgramStart } from "./host";

export class NotInstalled extends Error {}

/**
 * Starts a program of WSL. Its PATH holds the folders of Windows as well: an agent from there would work with the paths,
 * the settings and the conversations of Windows.
 */
const OWN_IN_WSL = `found=$(command -v "$0")
case "$found" in "" | /mnt/[a-z]/*) echo "$0: command not found in this system" >&2; exit 127 ;; esac
exec "$found" "$@"`;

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
