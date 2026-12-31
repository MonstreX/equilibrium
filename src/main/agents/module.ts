import type { Account, AccountStatus, EnvId } from "@shared/types";
import type { Usage } from "../accounts/limits";
import type { Share, ShareResult } from "../accounts/links";
import type { StatusTeller } from "../accounts/status";
import type { ChatProvider } from "../chat/agent";

export interface Conversation {
  env: EnvId;
  /** The folder it belongs to. */
  cwd: string;
  sessionId: string;
}

/** A conversation that is open in a running agent. */
export interface OpenConversation {
  pid: number;
  /** When the process was started, in the words of its system: the number alone may belong to another one by now. */
  start: string;
  sessionId: string;
  /** Folder the agent works in, native to its environment. */
  cwd: string;
}

export interface Conversations {
  open: OpenConversation[];
  /** Numbers of the processes whose files cannot be read now. */
  unread: number[];
}

/** The commands for a shell, and what is known of the agent there. */
export interface TerminalPart {
  login: string;
  /** On a server, if the usual one waits for a browser on the same computer. */
  loginAway?: string;
  /** Begins a conversation, with this number if the agent takes one. In Windows the shell is PowerShell. */
  start(env: EnvId, sessionId?: string): string | undefined;
  resume(sessionId: string): string;
  /** Whether a profile has the conversation; `null` is the main one. */
  has(conversation: Conversation, profile: string | null): Promise<boolean>;
  /** The conversations that are open in its running processes, from what it writes into a profile about them. */
  records?(env: EnvId, profile: string): Promise<Conversations>;
  /** The conversation whose number begins so, for an agent that shows it in the title of its window. */
  findShown?(
    env: EnvId,
    profile: string | null,
    shown: string,
  ): Promise<{ sessionId: string; cwd: string } | undefined>;
  /** Tells its limits and its context through files of the tab. */
  teller?: StatusTeller;
}

export interface AccountsPart {
  /** The default profile; its conversations are common for all the others. */
  main(env: EnvId): Promise<string>;
  status(account: Account): Promise<AccountStatus>;
  limits(account: Account): Promise<Usage>;
  /** Makes the conversations of a profile common with those of the main one. */
  share(share: Omit<Share, "folder"> & { projectPath: string }): Promise<ShareResult>;
}

/** Everything the app can do with an agent. What the window has to know beforehand is in `@shared/agents`. */
export interface AgentModule {
  /** Looks only for the program and does not start it. */
  isInstalled(env: EnvId): Promise<boolean>;
  /** Asks the program for its version; without an answer, nothing. */
  version?(env: EnvId): Promise<string | undefined>;
  terminal: TerminalPart;
  chat: ChatProvider;
  /** Missing if the app knows no accounts of the agent, and then no limits either. */
  accounts?: AccountsPart;
}
