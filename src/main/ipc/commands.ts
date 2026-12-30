import { t } from "@shared/texts";
import type { SavedCommand, Tab } from "@shared/types";
import type { Store } from "../store";
import type { Terminals } from "../terminal/terminals";
import { openTerminalTab, setActiveTab } from "./tabs";

type Starter = Pick<Terminals, "runFirstCommand" | "restart" | "states">;

/** The saved command a tab was opened for, unless it has been removed. */
export function commandOf(store: Store, tab: Tab): SavedCommand | undefined {
  if (tab.kind !== "terminal" || !tab.commandId) return undefined;
  return store.project(tab.projectId).commands.find(({ id }) => id === tab.commandId);
}

/**
 * At the start of the app a saved command waits for the user, and so its tab does not go on with an agent that has been
 * used there: the conversation is free for another tab. A login that was not done has ended with the app as well, so no
 * session waits for it any more. With `projectId` only for the tabs of a project that comes back.
 */
export function restCommands(store: Store, projectId?: string): void {
  const tabs = store.state.tabs
    .filter((tab) => tab.kind === "terminal")
    .filter((tab) => projectId === undefined || tab.projectId === projectId);
  const commands = tabs.filter((tab) => tab.commandId && tab.running);
  const logins = tabs.filter((tab) => tab.next);
  if (commands.length + logins.length === 0) return;
  store.update(() => {
    for (const tab of logins) delete tab.next;
    for (const tab of commands) {
      delete tab.running;
      delete tab.context;
    }
  });
}

/** Every command has its own tab. One that is already there is shown, and starts again if the command has ended. */
export async function openCommand(
  store: Store,
  terminals: Starter,
  projectId: string,
  commandId: string,
): Promise<Tab> {
  const command = store.project(projectId).commands.find(({ id }) => id === commandId);
  if (!command) throw new Error(t().shell.commandNotFound);
  const open = store.state.tabs.find((tab) => tab.kind === "terminal" && tab.commandId === commandId);
  if (open) {
    setActiveTab(store, projectId, open.id);
    if (!["working", "attention"].includes(terminals.states()[open.id])) await runCommand(store, terminals, open.id);
    return open;
  }
  const tab = openTerminalTab(store, projectId, command.shell, command.name, { commandId });
  terminals.runFirstCommand(tab.id);
  return tab;
}

/** Ends what runs in the tab and starts its command from the beginning, in a new shell. */
export async function runCommand(store: Store, terminals: Starter, tabId: string): Promise<void> {
  const tab = store.tab(tabId);
  const command = commandOf(store, tab);
  if (tab.kind !== "terminal" || !command) throw new Error(t().shell.commandGone);
  // It may have been changed since the tab was opened.
  if (tab.shell !== command.shell) {
    store.update(() => {
      tab.shell = command.shell;
    });
  }
  terminals.runFirstCommand(tabId);
  await terminals.restart(tabId);
}
