import { perLanguage, t } from "@shared/texts";
import type { GitCommit, GitStatus, Project } from "@shared/types";
import { useEffect, useState } from "react";
import { FileIcon } from "../icons/FileIcon";
import { ask, bridge, send, showError, useView } from "../state";
import { StatusText } from "./FileTree";
import { statusClass, withStatus } from "./status";
import { refreshFiles, useFiles, useVersion } from "./store";

const PAGE = 100;

/** Changing the branch changes the files under a program that works with them. */
async function changeBranch(project: Project, branch: string): Promise<void> {
  const { app, tabStates } = useView.getState();
  const busy = app?.tabs.filter(
    ({ id, projectId }) => projectId === project.id && ["working", "attention", "background"].includes(tabStates[id]),
  );
  const agreed =
    !busy?.length ||
    (await ask({
      title: t().changes.switchTitle(branch),
      text: t().changes.switchText(busy.map(({ title }) => title).join(", ")),
      action: t().changes.switch,
    }));
  if (!agreed) return;
  try {
    await bridge.invoke("gitCheckout", project.id, branch);
  } finally {
    refreshFiles(project.id);
  }
}

function Branches({ project, status }: { project: Project; status: GitStatus }) {
  const version = useVersion(project.id);
  const [branches, setBranches] = useState<string[]>([]);
  const [changing, setChanging] = useState(false);
  useEffect(() => {
    if (version >= 0) bridge.invoke("gitBranches", project.id).then(setBranches, showError);
  }, [project.id, version]);
  const { branch } = status;
  const change = (next: string) => {
    setChanging(true);
    changeBranch(project, next)
      .catch(showError)
      .finally(() => setChanging(false));
  };
  return (
    <label className="git-panel__branch">
      <span>{t().changes.branch}</span>
      <select
        className="field"
        value={branch ?? ""}
        disabled={changing}
        onChange={(event) => change(event.target.value)}
      >
        {/* A commit without a branch, or a branch without commits, is not in the list. */}
        {!branches.includes(branch ?? "") && <option value={branch ?? ""}>{branch ?? t().changes.noBranch}</option>}
        {branches.map((name) => (
          <option key={name}>{name}</option>
        ))}
      </select>
    </label>
  );
}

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

const dayAndTime = perLanguage(
  (language) => new Intl.DateTimeFormat(language, { dateStyle: "short", timeStyle: "short" }),
);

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
        {commits.map(({ hash, subject, author, date }) => (
          <li key={hash}>
            <button
              type="button"
              className="git-panel__item git-panel__item--commit"
              title={`${hash.slice(0, 8)} ${subject}`}
              onClick={() => send("openDiff", project.id, hash)}
            >
              <span className="git-panel__subject">{subject}</span>
              <span className="git-panel__author">
                {author}, {dayAndTime().format(date)}
              </span>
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
      <Branches project={project} status={status} />
      <Changes project={project} status={status} />
      <Commits project={project} />
    </div>
  );
}
