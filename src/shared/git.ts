import type { GitPullSent, GitPullWanted, GitPullWay, GitToPull } from "./pull-request";

/** What the window and the core tell each other about the repository of a project. */

export interface GitFileChange {
  path: string;
  /** One-letter status as git prints it: M, A, D, R, ?… */
  status: string;
  /** The name before a file was renamed. */
  oldPath?: string;
  /** A repository inside of this one, which git lists as a whole. */
  dir?: true;
  /** How much of the change goes into the next commit; nothing of it without this. */
  staged?: "part" | "all";
  /** Lines that came and went, where they are counted. */
  lines?: { added: number; removed: number };
}

export interface GitDiff {
  text: string;
  /** The changes are too long, and their end is left out. */
  cut: boolean;
  /** Number of new files that are left out for the same reason. */
  hidden: number;
  /** New files that could not be read, for example because another program holds them. */
  unread?: string[];
}

export interface GitStatus {
  isRepo: boolean;
  branch: string | null;
  /** A merge was begun and is not committed yet. */
  merging?: true;
  /** The branch it follows, as `origin/main`. */
  upstream?: string;
  /** Commits that the branch it follows does not have, and the other way round. */
  ahead?: number;
  behind?: number;
  changes: GitFileChange[];
  /** Files of the repository outside of the project's folder that go into the next commit as well. */
  stagedOutside?: number;
  /** Changed since the last commit; git does not count the lines of new files it does not know yet. */
  lines?: { added: number; removed: number };
  /** Those of the files in the tabs of the project that git ignores. */
  ignored?: string[];
}

export interface GitCommit {
  hash: string;
  author: string;
  date: number;
  subject: string;
}

/** A name that is at a commit. */
export interface GitRef {
  /** `head` is the project itself, when it is on no branch. */
  kind: "branch" | "remote" | "tag" | "head";
  name: string;
  isCurrent?: true;
}

export interface GitHistoryCommit extends GitCommit {
  parents: string[];
  refs: GitRef[];
  /** On no server yet. */
  isLocal?: true;
}

export interface GitHistoryQuery {
  /** At most so many, the newest first. */
  count: number;
  /** Of all branches and not only of the current one. */
  isAll: boolean;
  /** In the message, in the name of the author, or the beginning of the number; empty for all commits. */
  words: string;
}

export interface GitHistory {
  commits: GitHistoryCommit[];
  hasMore: boolean;
}

export interface GitCommitDetails {
  hash: string;
  author: string;
  mail: string;
  date: number;
  message: string;
  files: GitFileChange[];
}

export interface GitLastCommit {
  hash: string;
  /** All of it. */
  message: string;
  /** Others may have it: it is not changed any more. */
  isOnServer: boolean;
  /** One usually; none of the first commit, and two of a merge. */
  parents: number;
}

export interface GitBranch {
  /** Without the name of the server. */
  name: string;
  /** The server it is on, as of the last Fetch; without it the branch is on this computer. */
  remote?: string;
  current?: true;
  /** Its last commit. */
  hash: string;
}

export interface GitBranches {
  branches: GitBranch[];
  /** All servers the repository knows, also those without branches. */
  remotes: string[];
  /** Changes that were laid aside wait. */
  hasStash?: true;
}

/** With conflicts it waits for the user; `nothing` if all was there already. */
export type GitMerged = "merged" | "nothing" | "conflicts";

/** What a Push names: exactly the commit the user has seen. */
export interface GitPushed {
  remote: string;
  branch: string;
  hash: string;
}

/** What a Push would send, as of the last Fetch. */
export interface GitToPush extends GitPushed {
  /** The newest first, and not all of them if they are very many. */
  commits: GitCommit[];
  total: number;
  /** The server does not know the branch yet. */
  isNew: boolean;
  /** The last commit the server has of it. */
  sent?: string;
  /** Commits of the server that are missing here: it will refuse. */
  behind: number;
}

/**
 * What an agent is asked to describe: the commit that is about to be made, or with `amends` the last one with it; or the
 * pull request from one commit into the branch of another. Its first line is the title.
 */
export type Described = { kind: "commit"; amends?: boolean } | { kind: "pull"; base: string; hash: string };

export interface GitApi {
  gitStatus(projectId: string): GitStatus;
  gitBranches(projectId: string): GitBranches;
  /** A branch of a `remote` is taken over, if there is none of its name here yet. */
  gitCheckout(projectId: string, branch: string, remote?: string): void;
  /** Begins at the commit that is there now or at another one, and goes to it. */
  gitNewBranch(projectId: string, name: string, from?: string): void;
  gitHistory(projectId: string, query: GitHistoryQuery): GitHistory;
  gitCommitDetails(projectId: string, hash: string): GitCommitDetails;
  gitDiff(projectId: string, commit: string | null, file?: string): GitDiff;
  /** Takes these files into the next commit or out of it. */
  gitStage(projectId: string, files: string[], isOn: boolean): void;
  gitLastCommit(projectId: string): GitLastCommit | null;
  /** With `amends` it takes the place of this commit, which has to be the last one. A merge needs no message. */
  gitCommit(projectId: string, message: string, amends?: string): void;
  /** Takes this commit, which has to be the last one, back; its changes stay ticked. */
  gitUndoCommit(projectId: string, hash: string): void;
  gitMerge(projectId: string, branch: string, remote?: string): GitMerged;
  gitAbortMerge(projectId: string): void;
  /** Tells whether there was anything to lay aside. */
  gitStash(projectId: string, message: string): boolean;
  gitStashPop(projectId: string): void;
  gitFetch(projectId: string): void;
  /** Only goes forward. Tells how many commits have come. */
  gitPull(projectId: string): number;
  gitToPush(projectId: string): GitToPush;
  gitPush(projectId: string, what: GitPushed): void;
  /** What a pull request into `base` would have, without it into the main branch of the server. */
  gitToPull(projectId: string, base?: string): GitToPull;
  gitPullDiff(projectId: string, base: string, hash: string, file: string): GitDiff;
  /** Asks the server, if the program for that is there. */
  gitPullWay(projectId: string, remote: string, branch: string): GitPullWay;
  gitSendPull(projectId: string, wanted: GitPullWanted): GitPullSent;
  /** Ends the Commit, Fetch, Pull or Push that is under way. */
  gitStop(projectId: string): void;
}
