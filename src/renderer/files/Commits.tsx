import type { GitCommit } from "@shared/git";
import { t } from "@shared/texts";
import type { Project } from "@shared/types";
import { useEffect, useState } from "react";
import { bridge, send, showError } from "../state";
import { CommitText } from "./CommitText";
import { useVersion } from "./store";

const PAGE = 100;

/** The history; a click shows what a commit has changed. */
export function Commits({ project }: { project: Project }) {
  const version = useVersion(project.id);
  /** How many the user wants to see; the whole list is read again, so it has no gaps after a new commit. */
  const [count, setCount] = useState(PAGE);
  const [commits, setCommits] = useState<GitCommit[]>([]);
  useEffect(() => {
    let current = version >= 0;
    bridge.invoke("gitLog", project.id, count).then((read) => {
      if (current) setCommits(read);
    }, showError);
    return () => {
      current = false;
    };
  }, [project.id, version, count]);
  return (
    <div className="changes__list">
      <ul>
        {commits.map((commit) => (
          <li key={commit.hash}>
            <button
              type="button"
              className="git-panel__item"
              title={`${commit.hash.slice(0, 8)} ${commit.subject}`}
              onClick={() => send("openDiff", project.id, commit.hash)}
            >
              <CommitText commit={commit} />
            </button>
          </li>
        ))}
      </ul>
      {commits.length >= count && (
        <button type="button" className="button" onClick={() => setCount(commits.length + PAGE)}>
          {t().changes.more}
        </button>
      )}
    </div>
  );
}
