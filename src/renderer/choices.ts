import { accountFor, accountOfTab, accountsOf, agentOf, tabWith } from "@shared/accounts";
import { aboutAgent, agentsOn, usualAgent } from "@shared/agents";
import type { SavedSession } from "@shared/api";
import { serverOf } from "@shared/env";
import { type AgentCheck, isSession, type SessionView } from "@shared/session-choice";
import { t } from "@shared/texts";
import type { Account, AppState, Limits, LimitWindow, Project, ProviderId, Tab } from "@shared/types";
import { startAccount } from "./accounts";
import { resetTime, usedNow } from "./limits";

/** Who can do the work of a session. */
export interface Worker {
  provider: ProviderId;
  /** Missing for an agent without accounts, and for one that has none yet. */
  account?: Account;
}

export const keyOfWorker = ({ provider, account }: Worker): string => `${provider} ${account?.id ?? ""}`;

/** One agent with each of its accounts in the system. */
export function workersOf(app: AppState, project: Pick<Project, "env">, provider: ProviderId): Worker[] {
  const accounts = accountsOf(app, project, provider);
  return accounts.length > 0 ? accounts.map((account) => ({ provider, account })) : [{ provider }];
}

/** All agents the user works with, each with all of its accounts in the system. */
export const workersIn = (app: AppState, project: Pick<Project, "env">): Worker[] =>
  agentsOn(app.settings).flatMap((provider) => workersOf(app, project, provider));

/** As long as nothing else is known, a session can be opened. */
export const canWork = (check: AgentCheck | undefined): boolean =>
  check?.state !== "missing" && check?.state !== "loggedOut";

/** What a new session begins with: the last choice of the project that still works, then what is usual there. */
export function firstChoice(
  app: AppState,
  project: Project,
  checkOf: (worker: Worker) => AgentCheck | undefined,
): { worker: Worker | undefined; view: SessionView } {
  const workers = workersIn(app, project);
  const find = (provider: ProviderId, accountId: string | undefined) =>
    workers.find((one) => one.provider === provider && one.account?.id === accountId);
  const usual = usualAgent(project, app.settings);
  const recent = (project.recent ?? []).filter(isSession);
  const wanted = [
    ...recent.map(({ provider, accountId, view }) => ({ worker: find(provider, accountId), view })),
    ...[find(usual, startAccount(app, project, usual)?.id), ...workers].map((worker) => ({ worker, view: undefined })),
  ].filter(({ worker }) => worker !== undefined);
  const first = wanted.find(({ worker }) => worker && canWork(checkOf(worker))) ?? wanted[0];
  return { worker: first?.worker, view: first?.view ?? "chat" };
}

/** The chat a conversation is wanted for: it goes on there, as a chat and under the account of that chat. */
export interface From {
  from?: string;
  /** The account that chat has for itself. */
  accountId?: string;
}

export interface Chosen {
  worker?: Worker;
  view?: SessionView;
}

/** How a saved conversation goes on. */
export interface Way {
  /** The tab the conversation is open in. */
  tab?: Tab;
  worker: Worker;
  view: SessionView;
  /** Under the account it would have without a choice. */
  isUsual: boolean;
}

/** Without a choice it goes on as it is now, or as it was when its tab was closed. */
function usualWay(app: AppState, one: SavedSession, project: Project | undefined, { from, accountId }: From) {
  const { provider, sessionId, env } = one;
  const place = project ?? { env, accounts: {} };
  const tab = tabWith(app, one);
  const usual = startAccount(app, place, provider);
  if (tab?.kind === "chat" || tab?.kind === "terminal") {
    return { tab, account: accountFor(app, tab, provider) ?? usual, view: tab.kind };
  }
  const known = (id: string | undefined) => accountsOf(app, place, provider).find((account) => account.id === id);
  if (from) return { account: known(accountId) ?? usual, view: "chat" as const };
  const past = app.pastUses.find((use) => use.sessionId === sessionId && (use.server ?? null) === serverOf(env));
  const view = aboutAgent(provider).resumesInTerminal ? (past?.view ?? "chat") : "chat";
  return { account: known(past?.accountId) ?? usual, view };
}

/** How it goes on with what the user has chosen for it. */
export function chosenWay(
  app: AppState,
  one: SavedSession,
  project: Project | undefined,
  from: From,
  chosen: Chosen,
): Way {
  const { tab, account, view } = usualWay(app, one, project, from);
  const usual: Worker = { provider: one.provider, account };
  const worker = chosen.worker ?? usual;
  return { tab, worker, view: chosen.view ?? view, isUsual: keyOfWorker(worker) === keyOfWorker(usual) };
}

/** The limit that is used up and comes back last, if there is one. */
export function reachedLimit(limits: Limits | undefined, now: number): LimitWindow | undefined {
  const full = [limits?.fiveHour, limits?.weekly].filter((one) => one !== undefined && usedNow(one, now) >= 100);
  return full.toSorted((a, b) => (b?.resetsAt ?? 0) - (a?.resetsAt ?? 0))[0];
}

export interface Told {
  text: string;
  /** Needs a look before the choice. */
  isWarning: boolean;
}

/** What is to be known of a worker, in a few words. */
export function tellCheck(check: AgentCheck | undefined, limits: Limits | undefined, now: number): Told {
  const { states } = t().session;
  if (check && check.state !== "ready") return { text: states[check.state], isWarning: check.state !== "asleep" };
  const limit = reachedLimit(limits, now);
  if (limit) {
    const text = limit.resetsAt === null ? states.limit : states.limitUntil(resetTime(limit.resetsAt, now));
    return { text, isWarning: true };
  }
  return { text: check ? states.ready : states.checking, isWarning: false };
}

export const ACCOUNT_COLORS = ["#5b8def", "#d9776b", "#5fae7b", "#c79a4b", "#a07bd6", "#4fa9b5", "#cf6f9f", "#7f8a9b"];

/**
 * A picture for an account: what the user has chosen, or the beginning of its name, longer if another account of the agent
 * begins with it, too.
 */
export function signOf(account: Account, accounts: Account[]): { letters: string; color: string } {
  const start = (name: string, length: number) => [...name].slice(0, length).join("").toUpperCase();
  const others = accounts.filter(({ id, provider }) => id !== account.id && provider === account.provider);
  const isShort = others.every(({ name }) => start(name, 1) !== start(account.name, 1));
  const place = accounts.findIndex(({ id }) => id === account.id);
  return {
    letters: account.letters ?? start(account.name, isShort ? 1 : 2),
    color: account.color ?? ACCOUNT_COLORS[Math.max(0, place) % ACCOUNT_COLORS.length],
  };
}

/** Whether the agent has several accounts in a system: a single one needs no sign to be told apart. */
export const needsSign = (app: AppState, { provider, env }: Account): boolean =>
  accountsOf(app, { env }, provider).length > 1;

/** The account an agent works under in a tab, if it has to be told apart from others. */
export function signedAccount(app: AppState, tab: Tab): Account | undefined {
  if ((tab.kind !== "chat" && tab.kind !== "terminal") || !agentOf(tab)) return undefined;
  const account = accountOfTab(app, tab);
  return account && needsSign(app, account) ? account : undefined;
}
