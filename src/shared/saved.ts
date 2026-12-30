import type { ChatItem, ConversationInfo, EnvId, ProviderId } from "./types";

/** Names a saved conversation. */
export interface SessionRef {
  env: EnvId;
  provider: ProviderId;
  sessionId: string;
  /** The folder Claude Code keeps it in: copies in several of them have the same number. */
  place?: string;
}

/** A saved conversation with what is known of it without reading it. */
export interface SavedSession extends ConversationInfo, SessionRef {
  /** Where it was held; empty if the agent has not written it down. */
  folder: string;
  /** The project of this folder, if there is one. */
  projectId?: string;
  isArchived: boolean;
  createdAt?: number;
  /** Bytes on the disk. */
  size?: number;
  branch?: string;
  model?: string;
  /** From an earlier search: it may have changed since. */
  isOld?: boolean;
}

/** A system conversations may be kept in: Windows, or one of WSL. */
export interface SystemInfo {
  env: EnvId;
  /** Looking into one that is not running would start it. */
  isRunning: boolean;
}

/** The conversations of an agent in a system as they were found last. */
export interface KeptSessions {
  env: EnvId;
  provider: ProviderId;
  /** When all of them were read; missing if that was never done to the end. */
  at?: number;
  sessions: SavedSession[];
}

/** What a search has found. */
export interface FoundSessions {
  sessions: SavedSession[];
  /** Not so if it was stopped before the end. */
  isWhole: boolean;
  /** Nobody has looked: the system is not running. */
  isStopped?: boolean;
}

/** A conversation in which the words were said. */
export interface TextMatch extends SessionRef {
  /** In how many messages. */
  count: number;
  /** What stands around them in the newest of these. */
  quote: string;
  /** The user has said it. */
  isMine: boolean;
  at?: number;
}

/** How far the texts have been read, in bytes of the files. */
export interface TextProgress {
  left: number;
  total: number;
  /** So many files could not be read. */
  missing?: number;
  /** Nobody has read: the system is not running. */
  isStopped?: boolean;
}

export interface PastConversation extends SessionRef {
  /** The project it was held in. Without it only the folder counts. */
  projectId?: string;
  folder: string;
  title: string;
}

/** A part of a saved conversation. */
export interface Look {
  items: ChatItem[];
  /** Something is before it. */
  hasEarlier: boolean;
  /** Why the newest messages may be missing. */
  problem?: string;
}
