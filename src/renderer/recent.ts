import { offeredShells } from "@shared/accounts";
import { usualShell } from "@shared/env";
import { isSession, type Recent, type SessionView } from "@shared/session-choice";
import type { AppState, Project, SavedCommand, ShellInfo } from "@shared/types";
import { type Worker, workersIn } from "./choices";

/** What the user has opened in a project before, and can open again as it is. */
export type RecentItem =
  | { kind: "session"; worker: Worker; view: SessionView }
  | { kind: "shell"; shell: ShellInfo }
  | { kind: "command"; command: SavedCommand };

const MOST_SHOWN = 3;

/** The last of them, without those that are not there any more: an account, an agent, a shell or a command. */
export function recentOf(app: AppState, project: Project, shells: ShellInfo[]): RecentItem[] {
  const workers = workersIn(app, project);
  const itemOf = (one: Recent): RecentItem[] => {
    if (isSession(one)) {
      const worker = workers.find(
        ({ provider, account }) => provider === one.provider && account?.id === one.accountId,
      );
      return worker ? [{ kind: "session", worker, view: one.view }] : [];
    }
    if ("shell" in one) {
      const shell = offeredShells(shells, project).find(({ id }) => id === one.shell);
      return shell && shell.id !== usualShell(project.env) ? [{ kind: "shell", shell }] : [];
    }
    const command = project.commands.find(({ id }) => id === one.commandId);
    return command ? [{ kind: "command", command }] : [];
  };
  return (project.recent ?? []).flatMap(itemOf).slice(0, MOST_SHOWN);
}
