import type { GitCommit, GitFileChange } from "./git";

/** What the window of a pull request and the core tell each other. */

/** All that a pull request would have, as of the last Fetch. */
export interface GitToPull {
  remote: string;
  branch: string;
  hash: string;
  /** The last commit the server has of the branch; missing if it does not know the branch yet. */
  sent?: string;
  /** How many commits the server does not have yet. */
  unsent: number;
  /** Commits of the server that are missing here: it will refuse a Push. */
  behind: number;
  /** The branches it can go into, and the one that is chosen. */
  bases: string[];
  base: string;
  baseHash: string;
  /** The branch is the main one of the server, where pull requests go to and not from. */
  isMain?: true;
  /** The newest first, and not all of them if they are very many. */
  commits: (GitCommit & { isLocal?: true })[];
  total: number;
  files: GitFileChange[];
  /** The same for what the server has of the branch already, if that is not all: a pull request without a Push. */
  onServer?: Pick<GitToPull, "commits" | "total" | "files">;
  /** What is not committed does not go. */
  uncommitted: string[];
}

/** What a pull request without a Push would have. */
export const withoutPush = (what: GitToPull): GitToPull =>
  what.onServer && what.sent ? { ...what, ...what.onServer, hash: what.sent, unsent: 0 } : what;

/** How a pull request can be made: with the program `gh`, on a page of GitHub, or on a page whose address the server tells after a Push. */
export interface GitPullWay {
  kind: "gh" | "page" | "server";
  /** Why it is not `gh`. */
  why?: string;
  /** The branch has one already. */
  open?: { number: number; title: string; url: string };
}

export interface GitPullWanted {
  /** Only the commits, only the pull request for what the server has, or both. */
  how: "push" | "request" | "both";
  way: GitPullWay["kind"];
  /** All of it as it was shown. If anything of it is no longer so, nothing is sent. */
  shown: Pick<GitToPull, "remote" | "branch" | "hash" | "sent" | "base" | "baseHash">;
  title: string;
  text: string;
  isDraft: boolean;
}

export type GitPullSent =
  /** Nothing was sent: something is not as it was shown. */
  | { kind: "moved" }
  | { kind: "pushed" }
  | { kind: "created"; url: string }
  /** The page where the user goes on. Without `hasText` the description was too long for its address. */
  | { kind: "page"; url: string; hasText: boolean };

/** The words for the fields before the user or an agent has written something: a title, and what the commits say. */
export function firstWords({ branch, commits, total }: Pick<GitToPull, "branch" | "commits" | "total">): {
  title: string;
  text: string;
} {
  if (total === 1 && commits.length === 1) return { title: commits[0].subject, text: "" };
  const name = (branch.split("/").at(-1) ?? branch).replace(/[-_]+/g, " ").trim();
  const text = commits.map(({ subject }) => `- ${subject}`).reverse();
  return { title: name.charAt(0).toUpperCase() + name.slice(1), text: text.join("\n") };
}
