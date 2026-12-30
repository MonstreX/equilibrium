import type { ProviderId } from "./agents";

/** The two ways to work with an agent. */
export type SessionView = "chat" | "terminal";

/** Who does the work of a session. */
export interface SessionWorker {
  provider: ProviderId;
  /** Missing for an agent without accounts. */
  accountId?: string;
}

/** What the user chooses for a new session. */
export interface SessionChoice extends SessionWorker {
  view: SessionView;
}

/** What a login is needed for. */
export interface AfterLogin extends SessionChoice {
  /** The tab that goes on under this account then, instead of a new session. */
  tabId?: string;
}

/** Something the user has opened in a project: a session, a shell that is not the usual one, or a saved command. */
export type Recent = SessionChoice | { shell: string } | { commandId: string };

export const isSession = (one: Recent): one is SessionChoice => "provider" in one;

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

/** What the agent says after a login, and the account it is for: the first login of an agent makes one. */
export interface LoginResult extends AgentCheck {
  accountId?: string;
  /** The command of the login had run to its end when the agent was asked, and without an error. */
  isOver?: boolean;
}

/** Whether a new session of an agent can begin under an account. */
export interface AgentCheck {
  /** `asleep`: its system of WSL does not run, and it is not started only to look. `failed`: the agent did not say. */
  state: "ready" | "loggedOut" | "missing" | "asleep" | "failed";
  reason?: string;
}

/** Of sessions, and of the rest. More than are shown: some of them may be gone, as an account or a command. */
const MOST_RECENT = 10;
/** For older conversations the usual account is good enough. */
const MOST_PAST = 300;

export function keyOfRecent(one: Recent): string {
  if (isSession(one)) return `session ${one.provider} ${one.accountId ?? ""} ${one.view}`;
  return "shell" in one ? `shell ${one.shell}` : `command ${one.commandId}`;
}

/** The last different ones, the newest first. Many commands do not push out the sessions: a new one begins as the last. */
export function withRecent(known: Recent[], one: Recent): Recent[] {
  const all = [one, ...known.filter((other) => keyOfRecent(other) !== keyOfRecent(one))];
  const kept = [all.filter(isSession), all.filter((other) => !isSession(other))].flatMap((kind): Recent[] =>
    kind.slice(0, MOST_RECENT),
  );
  return all.filter((other) => kept.includes(other));
}

/** Each conversation once, the newest first. */
export function withPast(known: PastUse[], uses: PastUse[]): PastUse[] {
  const ids = new Set(uses.map(({ sessionId }) => sessionId));
  return [...uses, ...known.filter(({ sessionId }) => !ids.has(sessionId))].slice(0, MOST_PAST);
}
