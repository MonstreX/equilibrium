import type { GitCommit } from "@shared/git";
import { shortWhen } from "../when";

/** A commit in two lines: what, then who and when. */
export function CommitText({ commit: { subject, author, date } }: { commit: GitCommit }) {
  return (
    <span className="commit-text">
      <span className="commit-text__subject">{subject}</span>
      <span className="commit-text__author">
        {author}, {shortWhen(date, Date.now())}
      </span>
    </span>
  );
}
