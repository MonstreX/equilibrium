import { accountFor, NO_PROJECT, shellEnv } from "@shared/accounts";
import { isInBar } from "@shared/panes";
import type { AgentCheck, LoginResult, SessionView } from "@shared/session-choice";
import { t } from "@shared/texts";
import type { Account, Project, Tab, TabState, TerminalTab } from "@shared/types";
import { switchAccount, switchChat } from "./accounts";
import { renewNow } from "./agent-checks";
import type { Worker } from "./choices";
import { openNew } from "./sessions";
import { bridge, showNotice, useView } from "./state";

/**
 * Opens the login of an agent in a tab. As soon as the agent is logged in, a session opens in its place, or the tab
 * `tabId` goes on under this account.
 */
export async function loginFor(
  project: Project,
  { provider, account }: Worker,
  view: SessionView,
  tabId?: string,
): Promise<void> {
  const next = { provider, ...(account ? { accountId: account.id } : {}), view, ...(tabId ? { tabId } : {}) };
  await bridge.invoke("loginFor", project.id, next);
}

/** The tab with a login that still has a session to open. */
function loginIn(tabId: string): TerminalTab | undefined {
  const tab = useView.getState().app?.tabs.find(({ id }) => id === tabId);
  return tab?.kind === "terminal" && tab.next ? tab : undefined;
}

function isShown({ id, projectId }: TerminalTab): boolean {
  const { app } = useView.getState();
  return app?.activeProjectId === projectId && app.activeTabs[projectId] === id;
}

/**
 * Whether there may be a login already, but maybe one that nobody accepts any more: a tab waits for the new one, or the
 * user has asked for it in the settings.
 */
function isAnew(tabId: string): boolean {
  const login = loginIn(tabId);
  if (login?.projectId === NO_PROJECT) return true;
  const asked = login?.next?.tabId;
  const isAsked = ({ id, projectId }: Tab) => id === asked && projectId === login?.projectId;
  return asked !== undefined && useView.getState().app?.tabs.some(isAsked) === true;
}

const WORKS: (TabState | undefined)[] = ["working", "attention", "background"];

/** The tab that has waited for the login goes on. */
async function goOnIn(project: Project, asked: Tab, account: Account | undefined, login: TerminalTab): Promise<void> {
  const { app, tabStates } = useView.getState();
  if (!app || (asked.kind !== "chat" && asked.kind !== "terminal")) return;
  await bridge.invoke("setActiveTab", project.id, asked.id);
  if (asked.kind === "chat") {
    // Also under the same account: an agent that has started without a login does not look for one again.
    const provider = login.next?.provider ?? asked.provider;
    const isOther = provider !== asked.provider;
    if (account || isOther) await switchChat(project, asked.id, { provider, account }, { later: true });
    // Nothing can wait for its end without an account on the list, and nothing is cut off without a word.
    else if (!WORKS.includes(tabStates[asked.id])) await bridge.invoke("chatRestart", asked.id);
  } else if (account && accountFor(app, asked, account.provider)?.id !== account.id)
    await switchAccount(project, account, asked.id);
  await bridge.invoke(login.panes ? "forgetNext" : "closeTab", login.id);
}

/** Nothing comes after a login from the settings: its window goes, and they show what the agent says now. */
async function endAlone({ id, shell, next }: TerminalTab, accountId: string | undefined): Promise<void> {
  await bridge.invoke("closeTab", id);
  showNotice(t().profiles.loggedIn);
  const account = useView.getState().app?.accounts.find((one) => one.id === accountId);
  if (next) renewNow([{ env: shellEnv(shell), worker: { provider: next.provider, account } }]);
}

async function openNext(tabId: string, { accountId }: LoginResult): Promise<void> {
  const { app } = useView.getState();
  const tab = loginIn(tabId);
  if (tab?.projectId === NO_PROJECT) return endAlone(tab, accountId);
  const project = app?.projects.find(({ id }) => id === tab?.projectId);
  if (!app || !tab?.next || !project) return;
  // The user may cancel, or go to another tab: then the session opens when they come back.
  const isWanted = () => loginIn(tabId) !== undefined && isShown(tab);
  if (!isWanted()) return;
  const account = app.accounts.find(({ id }) => id === accountId);
  const { tabId: askedId } = tab.next;
  const asked = app.tabs.find((one) => one.id === askedId && one.projectId === project.id);
  if (asked) return goOnIn(project, asked, account, tab);
  // It was closed meanwhile, so nothing is left to go on with.
  if (askedId) return void (await bridge.invoke("forgetNext", tabId));
  const order = app.tabs.filter((one) => one.projectId === project.id && isInBar(one)).map(({ id }) => id);
  const opened = await openNew(project, { provider: tab.next.provider, account, view: tab.next.view }, isWanted);
  if (!opened && !isWanted()) return;
  if (!opened || loginIn(tabId)?.panes) {
    // The user did not want it after all, or works in the other panes of this tab.
    await bridge.invoke("forgetNext", tabId);
    return;
  }
  const ids = order.flatMap((id) => (id === tabId ? [opened.id, id] : [id]));
  await bridge.invoke("reorderTabs", project.id, ids);
  await bridge.invoke("closeTab", tabId);
}

interface Question {
  /** The login may have ended while the agent was being asked. */
  isOnceMore: boolean;
  /** The user says that it is done. */
  isSaid: boolean;
  answer: Promise<AgentCheck | undefined>;
}

/** One for a tab, so that only one session opens. */
const questions = new Map<string, Question>();

async function askAgent(tabId: string, question: Omit<Question, "answer">): Promise<AgentCheck | undefined> {
  try {
    let result: LoginResult;
    let isDone: boolean;
    do {
      question.isOnceMore = false;
      result = await bridge.invoke("checkLogin", tabId);
      // The agent may still tell of the old one before the command has ended.
      isDone = result.state === "ready" && (result.isOver || question.isSaid || !isAnew(tabId));
    } while (!isDone && question.isOnceMore && loginIn(tabId));
    if (isDone) await openNext(tabId, result);
    return result;
  } catch (error) {
    // The user has cancelled meanwhile or closed the tab.
    if (!loginIn(tabId)) return undefined;
    throw error;
  } finally {
    questions.delete(tabId);
  }
}

/** Asks the agent whether it is logged in, and opens the session then. */
export function goOnAfterLogin(tabId: string, isSaid = false): Promise<AgentCheck | undefined> {
  const known = questions.get(tabId);
  if (known) {
    known.isOnceMore = true;
    known.isSaid ||= isSaid;
    return known.answer;
  }
  const question = { isOnceMore: false, isSaid, answer: Promise.resolve<AgentCheck | undefined>(undefined) };
  questions.set(tabId, question);
  question.answer = askAgent(tabId, question);
  return question.answer;
}
