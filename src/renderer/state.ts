import { setOwnAgents } from "@shared/agents";
import type { Api, Bridge, PastConversation } from "@shared/api";
import { DEFAULT_SETTINGS } from "@shared/defaults";
import { restingTabs } from "@shared/inactive";
import { tabsInOrder } from "@shared/order";
import type { SessionChoice } from "@shared/session-choice";
import { setLanguage, type Texts, t } from "@shared/texts";
import type { AppState, ProviderId, Settings, TabState } from "@shared/types";
import { create } from "zustand";

declare global {
  interface Window {
    ade: Bridge;
  }
}

export const bridge = window.ade;

export interface Question {
  title: string;
  text: string;
  /** Label of the button that agrees. */
  action: string;
  /** Label of a second button that agrees to more. */
  more?: string;
  answer(agreed: boolean | "more"): void;
}

export interface PastConversations {
  /** Without it those of all projects. */
  projectId?: string;
  accountId?: string;
  provider?: ProviderId;
  query?: string;
  /** The chat that has asked for them; the conversation takes its place. */
  from?: string;
}

export type SessionPage = "new" | "continue";

/** The window in which a session with an agent begins or goes on. */
export interface SessionWindow extends PastConversations {
  page: SessionPage;
  /** The terminal whose agent or account is to be changed, in the place of the pages. */
  tabId?: string;
  /** The conversation that is being handed over, and to whom if the user has chosen it already. */
  handOver?: { past: PastConversation; to?: Pick<SessionChoice, "provider" | "accountId"> };
}

interface View {
  app: AppState | null;
  tabStates: Record<string, TabState>;
  /** What has gone wrong, until the user has closed it. */
  errors: string[];
  /** Something that went well and needs no answer; it goes away by itself. */
  notice: string | null;
  question: Question | null;
  /** The page of the settings that is open. */
  settingsPage: keyof Texts["settings"]["pages"] | null;
  session: SessionWindow | null;
  /** The project in which the user looks for a file. */
  findFile: string | null;
  /** Projects whose account is being switched; it may take seconds. */
  switching: string[];
}

export const useView = create<View>(() => ({
  app: null,
  tabStates: {},
  errors: [],
  notice: null,
  question: null,
  settingsPage: null,
  session: null,
  findFile: null,
  switching: [],
}));

export const closeSession = () => useView.setState({ session: null });
export const closeFindFile = () => useView.setState({ findFile: null });

export function showError(error: unknown): void {
  const text = error instanceof Error ? error.message : String(error);
  useView.setState(({ errors }) => ({ errors: errors.includes(text) ? errors : [...errors, text] }));
}

export function closeError(text: string): void {
  useView.setState(({ errors }) => ({ errors: errors.filter((error) => error !== text) }));
}

const NOTICE_MS = 1800;
let noticeEnd: number | undefined;

export function showNotice(notice: string): void {
  window.clearTimeout(noticeEnd);
  useView.setState({ notice });
  noticeEnd = window.setTimeout(() => useView.setState({ notice: null }), NOTICE_MS);
}

/** A call whose result is not needed; a failure is shown to the user. */
export function send<K extends keyof Api>(method: K, ...args: Parameters<Api[K]>): void {
  bridge.invoke(method, ...args).catch(showError);
}

export function copyText(text: string): void {
  bridge.invoke("clipboardWrite", text).then(() => showNotice(t().words.copied), showError);
}

type Change = (app: AppState) => Partial<AppState>;
const changed = (app: AppState, change: Change): AppState => ({ ...app, ...change(app) });

/** The window shows a change at once; the core gets it later, or not at all. */
export function showAtOnce(change: Change): void {
  useView.setState(({ app }) => ({ app: app && changed(app, change) }));
}

/** What the core has told last, without the changes it has not answered yet. */
let told: AppState | null = null;
/** These changes, in their order. One that is answered stays until those before it are, or they would cover it. */
let waiting: { change: Change; answered: boolean }[] = [];
const withWaiting = (app: AppState) => waiting.reduce((shown, { change }) => changed(shown, change), app);

/**
 * Shows what the call will change. A state that was on its way before the core got the call does not know of it, and
 * would take the change back for a moment: a panel would go and come again, also while the user drags it.
 */
export function sendShown<K extends keyof Api>(change: Change, method: K, ...args: Parameters<Api[K]>): void {
  const own = { change, answered: false };
  waiting.push(own);
  showAtOnce(change);
  bridge
    .invoke(method, ...args)
    .catch((error) => {
      // The core has nothing to tell about a change it has refused.
      waiting = waiting.filter((one) => one !== own);
      if (told) useView.setState({ app: withWaiting(told) });
      showError(error);
    })
    .finally(() => {
      own.answered = true;
      const open = waiting.findIndex(({ answered }) => !answered);
      const done = waiting.splice(0, open < 0 ? waiting.length : open);
      // A change that had to wait for one before it may have covered newer news of the core.
      if (told && done.some((one) => one !== own)) useView.setState({ app: withWaiting(told) });
    });
}

export function changeSettings(patch: Partial<Settings>): void {
  sendShown(({ settings }) => ({ settings: { ...settings, ...patch } }), "updateSettings", patch);
}

export function sortTabs(projectId: string, ids: string[]): void {
  sendShown(({ tabs }) => ({ tabs: tabsInOrder(tabs, projectId, ids) }), "reorderTabs", projectId, ids);
}

export const ask = async (question: Omit<Question, "answer" | "more">): Promise<boolean> =>
  (await askWhich(question)) !== false;

/** The same with two ways to agree. */
export function askWhich(question: Omit<Question, "answer">): Promise<boolean | "more"> {
  return new Promise((resolve) => {
    // A second question replaces the first one, which then counts as refused.
    useView.getState().question?.answer(false);
    useView.setState({
      question: {
        ...question,
        answer: (agreed) => {
          useView.setState({ question: null });
          resolve(agreed);
        },
      },
    });
  });
}

/** The first listener: the language is set before anything is drawn with the new state. */
function followLanguage({ app }: View): void {
  if (!app) return;
  setLanguage(app.settings.language);
  setOwnAgents(app.settings.ownAgents);
  const page = document.documentElement;
  // Also the same value again has the browser work out the styles of every element, and this is called with every news.
  if (page.lang !== app.settings.language) page.lang = app.settings.language;
}

/** Draws a part of the window again after a change of the language, if nothing else would. */
export const useLanguage = () => useView((view) => view.app?.settings.language);

let closing = false;
/** The app is being closed: a question without an answer is no failure any more. */
export const isClosing = (): boolean => closing;

export function connectState(): void {
  bridge.on("closing", () => {
    closing = true;
  });
  useView.subscribe(followLanguage);
  bridge.on("state", (news) => {
    told = news;
    useView.setState(({ tabStates }) => {
      const app = withWaiting(news);
      const resting = restingTabs(app);
      const running = Object.entries(tabStates).filter(([tabId]) => !resting.has(tabId));
      const same = running.length === Object.keys(tabStates).length;
      return { app, tabStates: same ? tabStates : Object.fromEntries(running) };
    });
  });
  bridge.on("problem", ({ message }) => showError(message));
  bridge.on("tabState", ({ tabId, state }) =>
    useView.setState((view) => ({ tabStates: { ...view.tabStates, [tabId]: state } })),
  );
  Promise.all([bridge.invoke("getState"), bridge.invoke("getTabStates")])
    .then(([app, tabStates]) => {
      told = app;
      useView.setState((view) => ({ app: withWaiting(app), tabStates: { ...tabStates, ...view.tabStates } }));
    })
    .catch(showError);
}

/** The settings at this moment, for what happens outside of the drawing. */
export const settingsNow = (): Settings => useView.getState().app?.settings ?? DEFAULT_SETTINGS;

export function useSettings(): Settings {
  const settings = useView((view) => view.app?.settings);
  if (!settings) throw new Error("The state is not loaded yet");
  return settings;
}
