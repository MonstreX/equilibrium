import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { SavedSession } from "@shared/api";
import type {
  ChatImage,
  ChatInfo,
  ChatItem,
  ChatReport,
  EnvId,
  Limits,
  PermissionAnswer,
  SideAnswer,
  SideQuestion,
} from "@shared/types";
import type { Program } from "../browser/bridge";
import type { AgentProcess } from "../env/run";
import type { Loaded } from "./past";
import type { SavedStart, Tell } from "./saved";

export interface ChatOptions {
  model?: string;
  effort?: string;
  permissionMode?: string;
}

export interface ChatMessage {
  id: string;
  text: string;
  images: ChatImage[];
}

/** Tools of the app for one agent: the built-in browser, or what shows something in the chat. */
export interface ToolServer {
  name: string;
  /** The tools inside of this process. */
  server(): McpServer;
  /** Options that make Codex start a program with the same tools. */
  codexOptions: string[];
  /** The program itself, for agents that take it as it is. */
  program?: Program;
}

export interface AgentStart {
  env: EnvId;
  path: string;
  /** Profile folder; `null` is the default one. */
  profile: string | null;
  sessionId: string;
  /** The conversation has been saved before and goes on. */
  resume: boolean;
  options: ChatOptions;
  /** Works with a copy of the saved conversation and saves nothing. */
  copy?: boolean;
  /** Marks the processes of the chat, so that they can be found and ended with it. */
  vars: Record<string, string>;
  started(process: AgentProcess): void;
  servers?: ToolServer[];
  /** The agent gets the tools to keep a list of its tasks, if it needs them. */
  tasks?: boolean;
}

export interface AgentEvents {
  /** `isOld`: it is told again from the saved conversation. */
  item(item: ChatItem, isOld?: boolean): void;
  info(patch: Partial<ChatInfo>): void;
  /** The agent has taken a message. */
  taken(messageId: string): void;
  /** A message that was to go into the answer waits for its end after all. */
  waits?(messageId: string): void;
  /** The conversation has started anew. */
  reset(): void;
  limits(limits: Pick<Limits, "fiveHour" | "weekly">): void;
  /** The process has ended; `problem` is set when nobody asked it to. An error says more than its words, see `NotInstalled`. */
  ended(problem?: string | Error): void;
}

/** One running conversation. The rest of the app does not know which agent is behind it. */
export interface ChatAgent {
  /** `joins`: it goes into the answer that is under way, if the agent can take it there. Otherwise it waits. */
  send(message: ChatMessage, joins?: boolean): void;
  /** Gives back those of the messages it has not begun with, and returns their numbers. It will not answer them. */
  takeBack?(ids: string[]): Promise<string[]>;
  interrupt(): Promise<void>;
  /** Ends one piece of the work in the background; it may be over already. */
  stopWork(id: string): Promise<void>;
  /** Returns the item with the answer in it, or nothing if the question is no longer open. */
  answer(itemId: string, answer: PermissionAnswer): ChatItem | undefined;
  /** Returns what is in force now; it may differ from what was asked for. */
  configure(options: ChatOptions): Promise<ChatOptions>;
  /** Asks the agent about its account and its session, without a word in the conversation. */
  report(): Promise<ChatReport>;
  /** Answers beside the work and without a word in the conversation. The signal gives the question up. */
  aside(question: SideQuestion, signal: AbortSignal): Promise<SideAnswer>;
  /** Asks the process to end; it may take a moment. */
  close(): void;
}

/** A saved conversation as it was read before. */
export interface KeptSession extends SavedSession {
  /** What the agent keeps beside the file; it may change without the file. */
  beside?: string;
  /** Where its messages are. */
  file?: { path: string; size: number; changed: number };
}

/** A search through many files. */
export interface Search {
  /** Ends it early; the conversations that have been found until then are returned. */
  signal: AbortSignal;
  /** The conversation as it was read last. If nothing has changed, its file is not read again. */
  known(sessionId: string, place?: string): KeptSession | undefined;
  /** Whether this file held no conversation when it was in the same state. */
  wasEmpty(file: string, state: string): boolean;
  foundEmpty(file: string, state: string): void;
}

/** What can be done with saved conversations without opening them. */
export interface SessionKeeper {
  /** Those of a project, or without `path` those of all folders. */
  list(env: EnvId, path?: string, search?: Search): Promise<KeptSession[]>;
  rename(env: EnvId, sessionId: string, title: string): Promise<void>;
  archive(env: EnvId, sessionId: string, archived: boolean): Promise<void>;
  /** Only the copy in `place`, if there is one. */
  remove(env: EnvId, sessionId: string, place?: string): Promise<void>;
  /** Fails if an agent that goes on with it in the folder `path` would take another copy than that in `place`. */
  check?(env: EnvId, sessionId: string, place: string | undefined, path: string): Promise<void>;
}

export interface ChatProvider {
  /** Name of a new tab. */
  name: string;
  modes: string[];
  /** The agent gives a new conversation its number itself, and only when something has been said in it. */
  givesNumber?: boolean;
  start(start: AgentStart, events: AgentEvents): ChatAgent;
  sessions: SessionKeeper;
  /**
   * The end of the saved conversation, or `null` if there is none. Codex tells all of it only under the profile that has
   * gone on with it last, so it is asked under every one of `profiles`.
   */
  load(
    env: EnvId,
    path: string,
    sessionId: string,
    profiles?: (string | null)[],
    place?: string,
  ): Promise<Loaded | null>;
  /** Answers from a saved conversation, if there is a way without an agent that opens it, see `askSaved`. */
  askSaved?(start: SavedStart, question: string, signal: AbortSignal, tell: Tell): Promise<SideAnswer>;
}
