import { t } from "@shared/texts";
import type { GitCommit, GitStatus, Project } from "@shared/types";
import { useEffect, useState } from "react";
import { FileIcon } from "../icons/FileIcon";
import { bridge, send, showError } from "../state";
import { CommitText } from "./CommitText";
import { StatusText } from "./FileTree";
import { GitHead } from "./GitHead";
import { statusClass, withStatus } from "./status";
import { useFiles, useVersion } from "./store";

const PAGE = 100;

function Changes({ project, status }: { project: Project; status: GitStatus }) {
  const { changes } = status;
  return (
    <section className="git-panel__section">
      <header className="git-panel__header">
        <h3>{t().changes.count(changes.length)}</h3>
        {changes.length > 0 && (
          <button type="button" className="button" onClick={() => send("openDiff", project.id, null)}>
            {t().changes.showAll}
          </button>
        )}
      </header>
      <ul>
        {changes.map(({ path, status: change, dir }) => (
          <li key={path}>
            <button
              type="button"
              className="git-panel__item"
              title={withStatus(path, change)}
              onClick={() => send("openDiff", project.id, null, path)}
            >
              <FileIcon name={path} folder={dir && "closed"} />
              <span className={`git-panel__path${statusClass(change)}`}>
                <bdi>{path}</bdi>
              </span>
              <StatusText status={change} />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Commits({ project }: { project: Project }) {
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
    <section className="git-panel__section">
      <header className="git-panel__header">
        <h3>{t().changes.commits}</h3>
      </header>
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
    </section>
  );
}

export function GitPanel({ project }: { project: Project }) {
  const status = useFiles((view) => view.status[project.id]);
  const problem = useFiles((view) => view.problem[project.id]);
  // Git usually says itself what to do.
  if (problem) return <p className="side-panel__note side-panel__note--problem">{problem}</p>;
  if (!status) return null;
  if (!status.isRepo) return <p className="side-panel__note">{t().changes.notRepo}</p>;
  return (
    <div className="git-panel">
      <GitHead project={project} status={status} />
      <Changes project={project} status={status} />
      <Commits project={project} />
    </div>
  );
}
