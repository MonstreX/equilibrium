import { accountFor, shellEnv } from "@shared/accounts";
import { aboutAgent, FIRST_AGENT, isAgent } from "@shared/agents";
import { t } from "@shared/texts";
import type { TerminalTab } from "@shared/types";
import { moduleOf, whyUnknown } from "../agents";
import { findFolder } from "../env/folders";
import type { Store } from "../store";
import { commandOf } from "./commands";

/** Says something to the user without a question. */
type Tell = (message: string) => void;

interface Resumed {
  command?: string;
  /** The conversation cannot go on now, but it may at the next start. */
  later?: boolean;
}

/** An agent the user has started by hand goes on only with a conversation that is there. */
async function resumeCommand(store: Store, tab: TerminalTab, tell: Tell): Promise<Resumed> {
  if (!tab.running) return {};
  const { sessionId, cwd, provider = FIRST_AGENT } = tab.running;
  if (!isAgent(provider)) {
    tell(whyUnknown(provider));
    // Another version of the app may go on with it.
    return { later: true };
  }
  const agent = moduleOf(provider).terminal;
  const env = shellEnv(tab.shell);
  const command = agent.resume(sessionId);
  const folder = await findFolder(env, cwd);
  if (folder !== "there") {
    const reason = folder === "gone" ? t().agents.folderGone(cwd) : t().agents.folderAway(cwd);
    tell(t().agents.notContinued(tab.title, reason, command));
    return { later: folder === "unknown" };
  }
  const isIn = (dir: string | null) => agent.has({ env, cwd, sessionId }, dir);
  if (await isIn(accountFor(store.state, tab, provider)?.dir ?? null)) return { command };
  // Only the folder of the project itself is common for all accounts, and the main profile may be off the list.
  const others = store.state.accounts.filter((other) => other.env === env && other.provider === provider);
  for (const { name, dir } of [...others, { name: t().accounts.main, dir: null }]) {
    if (!(await isIn(dir))) continue;
    tell(t().agents.stayedWith(tab.title, name, cwd, command));
    break;
  }
  // Without a file there was nothing to keep: the user has not written anything to the agent.
  return {};
}

/** The conversations of all profiles are in the main one, see `AccountsPart.share`. */
async function agentCommand(
  store: Store,
  { projectId, title, agent }: TerminalTab,
  tell: Tell,
  asked: boolean,
): Promise<string | undefined> {
  if (!agent) return undefined;
  const { provider, sessionId } = agent;
  if (!isAgent(provider)) {
    tell(whyUnknown(provider));
    return undefined;
  }
  const { env, path: cwd } = store.project(projectId);
  const { has, resume, start } = moduleOf(provider).terminal;
  const isSaved = sessionId !== undefined && (await has({ env, cwd, sessionId }, null));
  // Nothing tells which conversation such an agent has begun in a terminal.
  const { name, profile } = aboutAgent(provider);
  if (!asked && !profile && sessionId === undefined) tell(t().agents.beginsAnew(title, name));
  return isSaved ? resume(sessionId) : start(env, sessionId);
}

/**
 * Command an agent tab starts with; the conversation goes on if it has already been saved. `asked` means that the user
 * wants the command now, and the tab does not just come back after a restart.
 */
export async function firstCommand(
  store: Store,
  tab: TerminalTab,
  tell: Tell,
  asked = false,
): Promise<string | undefined> {
  // The buttons of a saved command mean this command, also if the user has worked with an agent in its tab since then.
  const wantsSaved = asked && tab.commandId !== undefined;
  if (tab.running) {
    const { command, later } = wantsSaved ? {} : await resumeCommand(store, tab, tell);
    if (command || later) return command;
    // From now on the tab is what it was without that agent.
    store.update(() => {
      delete tab.running;
      delete tab.context;
    });
  }
  if (tab.commandId) return asked ? commandOf(store, tab)?.command : undefined;
  // The login was done or given up long ago; since then this is an ordinary terminal.
  if (tab.login) return asked ? loginCommand(store, tab) : undefined;
  return agentCommand(store, tab, tell, asked);
}

/** The core was started over SSH, so the browser of the user is on another computer. */
const isAway = (): boolean => process.env.SSH_CONNECTION !== undefined;

function loginCommand(store: Store, { accountId, next }: TerminalTab): string {
  const account = store.state.accounts.find(({ id }) => id === accountId);
  const { login, loginAway } = moduleOf(account?.provider ?? next?.provider ?? FIRST_AGENT).terminal;
  return isAway() && loginAway && !next?.byBrowser ? loginAway : login;
}
