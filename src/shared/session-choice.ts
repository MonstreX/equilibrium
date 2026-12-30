import type { ProviderId } from "./agents";

/** The two ways to work with an agent. */
export type SessionView = "chat" | "terminal";

/** What the user chooses for a new session. */
export interface SessionChoice {
  provider: ProviderId;
  /** Missing for an agent without accounts. */
  accountId?: string;
  view: SessionView;
}

/** What a conversation had when its tab was closed. */
export interface PastUse extends Omit<SessionChoice, "provider"> {
  sessionId: string;
}

/** A conversation to go on with, without a number a new one. */
interface Conversation {
  accountId?: string;
  sessionId?: string;
  title?: string;
}

export interface OpenTerminal extends Conversation {
  shell?: string;
  /** Runs in the terminal; only with it there is a conversation. */
  agent?: ProviderId;
}

export interface OpenChat extends Conversation {
  provider?: ProviderId;
  /** The chat whose place in the bar the new one takes, with its draft; refused while its agent answers. */
  insteadOf?: string;
}

/** Whether a new session of an agent can begin under an account. */
export interface AgentCheck {
  /** `asleep`: its system of WSL does not run, and it is not started only to look. `failed`: the agent did not say. */
  state: "ready" | "loggedOut" | "missing" | "asleep" | "failed";
  reason?: string;
}

const MOST_CHOICES = 3;
/** For older conversations the usual account is good enough. */
const MOST_PAST = 300;

const isSame = (one: SessionChoice, other: SessionChoice): boolean =>
  one.provider === other.provider && one.accountId === other.accountId && one.view === other.view;

/** The last different choices, the newest first. */
export const withChoice = (choices: SessionChoice[], choice: SessionChoice): SessionChoice[] =>
  [choice, ...choices.filter((one) => !isSame(one, choice))].slice(0, MOST_CHOICES);

/** Each conversation once, the newest first. */
export function withPast(known: PastUse[], uses: PastUse[]): PastUse[] {
  const ids = new Set(uses.map(({ sessionId }) => sessionId));
  return [...uses, ...known.filter(({ sessionId }) => !ids.has(sessionId))].slice(0, MOST_PAST);
}
