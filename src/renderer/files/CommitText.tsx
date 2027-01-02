import type { GitCommit, GitRef } from "@shared/git";
import { shortWhen } from "../when";

interface Props {
  commit: GitCommit;
  /** The branches and tags that are at it. */
  refs?: GitRef[];
  /** On no server yet. */
  isLocal?: boolean;
}

/** More names would leave no room for the words. */
const NAMES = 2;
/** The ones that say most come first. */
const ORDER = ["head", "branch", "tag", "remote"];
const rank = ({ kind, isCurrent }: GitRef) => (isCurrent ? 0 : ORDER.indexOf(kind) + 1);

/** A commit in two lines: what, then who and when. */
export function CommitText({ commit: { subject, author, date }, refs = [], isLocal }: Props) {
  const names = refs.toSorted((one, other) => rank(one) - rank(other));
  const others = names.slice(NAMES);
  return (
    <span className={`commit-text${isLocal ? " commit-text--local" : ""}`}>
      <span className="commit-text__subject">
        {names.slice(0, NAMES).map(({ kind, name, isCurrent }) => (
          <span key={`${kind} ${name}`} className={`git-ref git-ref--${isCurrent ? "head" : kind}`}>
            {name}
          </span>
        ))}
        {others.length > 0 && (
          <span className="git-ref git-ref--remote" title={others.map(({ name }) => name).join("\n")}>
            +{others.length}
          </span>
        )}
        {subject}
      </span>
      <span className="commit-text__author">
        {author}, {shortWhen(date, Date.now())}
      </span>
    </span>
  );
}
