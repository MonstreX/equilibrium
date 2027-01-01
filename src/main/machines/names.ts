import { DEFAULT_SETTINGS } from "@shared/defaults";
import { serverOf } from "@shared/env";
import type { Account, EnvId, Project, SavedCommand, Settings, ShellInfo, TerminalTab } from "@shared/types";

/**
 * A server is `ssh:<id>` for the window and `linux` for its own core (ADR-0015). Only here one becomes the other, field by
 * field: the text of a program or an agent may hold the same words.
 */

const THERE = "linux" satisfies EnvId;

export const envHere = (machineId: string): EnvId => `ssh:${machineId}`;

/** The usual shell is named like the environment, the others stand after it. */
export const shellHere = (machineId: string, shell: string): string =>
  shell === THERE ? envHere(machineId) : `${envHere(machineId)}/${shell}`;

/** Any other environment stays as it is, and the core on the server refuses it. */
export const envThere = (machineId: string, env: EnvId): EnvId => (serverOf(env) === machineId ? THERE : env);

export function shellThere(machineId: string, shell: string): string {
  const env = envHere(machineId);
  if (shell === env) return THERE;
  return shell.startsWith(`${env}/`) ? shell.slice(env.length + 1) : shell;
}

export function projectHere(machineId: string, project: Project): Project {
  const { recent } = project;
  return {
    ...project,
    env: envHere(machineId),
    commands: project.commands.map((one) => ({ ...one, shell: shellHere(machineId, one.shell) })),
    ...(recent && {
      recent: recent.map((one) => ("shell" in one ? { shell: shellHere(machineId, one.shell) } : one)),
    }),
  };
}

export const terminalHere = (machineId: string, tab: TerminalTab): TerminalTab => ({
  ...tab,
  shell: shellHere(machineId, tab.shell),
});

export const accountHere = (machineId: string, account: Account): Account => ({
  ...account,
  env: envHere(machineId),
});

export const shellInfoHere = (machineId: string, { id, name }: ShellInfo): ShellInfo => ({
  id: shellHere(machineId, id),
  name,
  env: envHere(machineId),
});

type Named = { env?: EnvId; shell?: string; commands?: SavedCommand[] };

/** What a call names in one of its arguments: a system, a shell, or the commands of a project. */
function namedThere(machineId: string, one: Named): Named {
  const { env, shell, commands } = one;
  return {
    ...one,
    ...(env && { env: envThere(machineId, env) }),
    ...(shell && { shell: shellThere(machineId, shell) }),
    ...(commands && {
      commands: commands.map((command) => ({ ...command, shell: shellThere(machineId, command.shell) })),
    }),
  };
}

const byEnv = (machineId: string, [env, ...rest]: unknown[]) => [envThere(machineId, env as EnvId), ...rest];
const byInput = (machineId: string, [input, ...rest]: unknown[]) => [namedThere(machineId, input as Named), ...rest];
/** The first argument is something else. */
const bySecond = (machineId: string, [first, ...rest]: unknown[]) => [first, ...byInput(machineId, rest)];

/** How the arguments of a call name them; every other call has none in it. */
const NAMING: Record<string, (machineId: string, args: unknown[]) => unknown[]> = {
  listEnvDirs: byEnv,
  addProject: byInput,
  createProject: byInput,
  addAccount: byInput,
  openLogin: byEnv,
  checkAgent: byEnv,
  agentVersion: byEnv,
  updateProject: bySecond,
  openTerminal: bySecond,

  keptSessions: byEnv,
  listSessions: byInput,
  stopListing: byEnv,
  readTexts: byInput,
  findTexts: (machineId, [query, env]) => [query, envThere(machineId, env as EnvId)],
  goneFolders: byEnv,
  renameSession: byInput,
  archiveSession: byInput,
  checkSession: byInput,
  deleteSession: (machineId, [session, older = []]) => [
    namedThere(machineId, session as Named),
    (older as Named[]).map((one) => namedThere(machineId, one)),
  ],
  lookInto: bySecond,
  handOver: byInput,
};

export const argsThere = (machineId: string, method: string, args: unknown[]): unknown[] =>
  Object.hasOwn(NAMING, method) ? NAMING[method](machineId, args) : args;

/** The settings that every core needs. Those of this computer mean nothing on another one. */
export function settingsThere(settings: Settings): Partial<Settings> {
  const { machines, machinesStop, hiddenDistros, editor, ...shared } = settings;
  // An older version may have left something in the file that no core knows any more.
  return Object.fromEntries(Object.entries(shared).filter(([name]) => Object.hasOwn(DEFAULT_SETTINGS, name)));
}
