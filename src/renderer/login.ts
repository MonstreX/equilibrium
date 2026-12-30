import { isInBar } from "@shared/panes";
import type { AgentCheck, LoginResult, SessionView } from "@shared/session-choice";
import type { Project, TerminalTab } from "@shared/types";
import type { Worker } from "./choices";
import { openNew } from "./sessions";
import { bridge, useView } from "./state";

/** Opens the login of an agent in a tab. The session opens in its place as soon as the agent is logged in. */
export async function loginFor(project: Project, { provider, account }: Worker, view: SessionView): Promise<void> {
  await bridge.invoke("loginFor", project.id, { provider, ...(account ? { accountId: account.id } : {}), view });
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

async function openNext(tabId: string, { accountId }: LoginResult): Promise<void> {
  const { app } = useView.getState();
  const tab = loginIn(tabId);
  const project = app?.projects.find(({ id }) => id === tab?.projectId);
  if (!app || !tab?.next || !project) return;
  // The user may cancel, or go to another tab: then the session opens when they come back.
  const isWanted = () => loginIn(tabId) !== undefined && isShown(tab);
  if (!isWanted()) return;
  const account = app.accounts.find(({ id }) => id === accountId);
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
  answer: Promise<AgentCheck | undefined>;
}

/** One for a tab, so that only one session opens. */
const questions = new Map<string, Question>();

async function askAgent(tabId: string, question: Omit<Question, "answer">): Promise<AgentCheck | undefined> {
  try {
    let result: LoginResult;
    do {
      question.isOnceMore = false;
      result = await bridge.invoke("checkLogin", tabId);
    } while (result.state !== "ready" && question.isOnceMore && loginIn(tabId));
    if (result.state === "ready") await openNext(tabId, result);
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
export function goOnAfterLogin(tabId: string): Promise<AgentCheck | undefined> {
  const known = questions.get(tabId);
  if (known) {
    known.isOnceMore = true;
    return known.answer;
  }
  const question = { isOnceMore: false, answer: Promise.resolve<AgentCheck | undefined>(undefined) };
  questions.set(tabId, question);
  question.answer = askAgent(tabId, question);
  return question.answer;
}
