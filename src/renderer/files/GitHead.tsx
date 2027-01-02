import type { GitBranches } from "@shared/git";
import { t } from "@shared/texts";
import type { GitStatus, Project } from "@shared/types";
import { useEffect, useRef, useState } from "react";
import { Loader } from "../components/Loader";
import { Icon } from "../icons/Icon";
import { bridge, showError } from "../state";
import { BranchMenu } from "./BranchMenu";
import { canStop, closePush, type GitWork, stopGit, useGitWork, usePushAsked } from "./git-work";
import { MoreMenu } from "./MoreMenu";
import { NewBranch } from "./NewBranch";
import { PullAsked } from "./PullDialog";
import { PushDialog } from "./PushDialog";
import { type GitAction, serverActions } from "./server-actions";
import { markChanged, useLiveVersion } from "./store";

function Action({ action, disabled }: { action: GitAction; disabled: boolean }) {
  const { icon, name, hint, reason, count, run } = action;
  return (
    <button
      type="button"
      className={`git-head__action${count ? " git-head__action--waits" : ""}`}
      aria-label={name}
      title={`${name}\n${reason ?? hint}`}
      disabled={disabled || reason !== undefined}
      onClick={run}
    >
      <Icon name={icon} />
      {count ? <span>{count}</span> : null}
    </button>
  );
}

function AtWork({ projectId, work }: { projectId: string; work: GitWork }) {
  return (
    <p className="git-head__work" role="status">
      <span className="git-head__sign">
        <Loader />
      </span>
      <span className="git-head__name">{t().gitPanel.works[work]}</span>
      <button type="button" className="button" onClick={() => stopGit(projectId)}>
        {t().words.stop}
      </button>
    </p>
  );
}

/**
 * Branches of the repository; nothing until they have been read. A branch that somebody begins or moves elsewhere changes
 * nothing in the state of the files, so they are looked at from time to time, and the list of commits hears of it from here.
 */
function useBranches(projectId: string): GitBranches | null {
  const version = useLiveVersion(projectId);
  const [known, setKnown] = useState<GitBranches | null>(null);
  const seen = useRef("");
  useEffect(() => {
    let isCurrent = version !== "";
    bridge.invoke("gitBranches", projectId).then(
      (read) => {
        const now = JSON.stringify(read);
        if (!isCurrent || now === seen.current) return;
        setKnown(read);
        if (seen.current) markChanged(projectId);
        seen.current = now;
      },
      (error) => {
        // Nobody has asked for it to be read once more, and the panel itself says why git does not answer.
        if (isCurrent && !seen.current) showError(error);
      },
    );
    return () => {
      isCurrent = false;
    };
  }, [projectId, version]);
  return known;
}

const NONE: GitBranches = { branches: [], remotes: [] };

/** The branch, what goes to the server and comes from it, and everything else git can do. */
export function GitHead({ project, status }: { project: Project; status: GitStatus }) {
  const { branch } = status;
  const known = useBranches(project.id);
  const work = useGitWork((all) => all[project.id]?.work);
  const [newName, setNewName] = useState<string | null>(null);
  const toPush = usePushAsked((all) => all[project.id]);
  const isOff = !known || work !== undefined;
  const actions = serverActions(project, status, known);
  return (
    <header className="git-head">
      <BranchMenu project={project} branch={branch} known={known ?? NONE} onNew={setNewName} />
      {work && canStop(work) ? (
        <AtWork projectId={project.id} work={work} />
      ) : (
        <div className="git-head__actions">
          {actions.map((action) => (
            <Action key={action.id} action={action} disabled={isOff} />
          ))}
          <MoreMenu {...{ project, status, actions, isOff }} known={known ?? NONE} onNew={() => setNewName("")} />
        </div>
      )}
      {newName !== null && (
        <NewBranch project={project} branch={branch} name={newName} onClose={() => setNewName(null)} />
      )}
      {toPush && <PushDialog project={project} what={toPush} onClose={() => closePush(project.id)} />}
      <PullAsked project={project} />
    </header>
  );
}
