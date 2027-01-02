import type { GitBranches } from "@shared/git";
import { t } from "@shared/texts";
import type { GitStatus, Project } from "@shared/types";
import { useEffect, useRef, useState } from "react";
import { Loader } from "../components/Loader";
import { Icon, type IconName } from "../icons/Icon";
import { bridge, showError } from "../state";
import { BranchMenu } from "./BranchMenu";
import {
  askPush,
  canStop,
  closePush,
  fetchAll,
  type GitWork,
  pull,
  stopGit,
  useGitWork,
  usePushAsked,
} from "./git-work";
import { NewBranch } from "./NewBranch";
import { PushDialog } from "./PushDialog";
import { markChanged, useLiveVersion } from "./store";

interface ActionProps {
  icon: IconName;
  name: string;
  hint: string;
  /** Why it cannot be done now. */
  reason?: string | false;
  count?: number;
  disabled: boolean;
  onClick(): void;
}

function Action({ icon, name, hint, reason, count, disabled, onClick }: ActionProps) {
  return (
    <button
      type="button"
      className={`git-head__action${count ? " git-head__action--waits" : ""}`}
      aria-label={name}
      title={`${name}\n${reason || hint}`}
      disabled={disabled || Boolean(reason)}
      onClick={onClick}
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
    bridge.invoke("gitBranches", projectId).then((read) => {
      const now = JSON.stringify(read);
      if (!isCurrent || now === seen.current) return;
      setKnown(read);
      if (seen.current) markChanged(projectId);
      seen.current = now;
    }, showError);
    return () => {
      isCurrent = false;
    };
  }, [projectId, version]);
  return known;
}

/** The branch, and what goes to the server and comes from it. */
export function GitHead({ project, status }: { project: Project; status: GitStatus }) {
  const { branch, upstream, ahead = 0, behind = 0 } = status;
  const words = t().gitPanel;
  const known = useBranches(project.id);
  const work = useGitWork((all) => all[project.id]?.work);
  const [newName, setNewName] = useState<string | null>(null);
  const toPush = usePushAsked((all) => all[project.id]);
  const isOff = !known || work !== undefined;
  const noServer = known?.remotes.length === 0 && t().git.noRemote;
  const noBranch = branch === null && t().git.notOnBranch;
  return (
    <header className="git-head">
      <BranchMenu project={project} branch={branch} known={known ?? { branches: [], remotes: [] }} onNew={setNewName} />
      {work && canStop(work) ? (
        <AtWork projectId={project.id} work={work} />
      ) : (
        <div className="git-head__actions">
          <Action
            icon="cloud"
            name={words.names.fetch}
            hint={words.fetchHint}
            reason={noServer}
            disabled={isOff}
            onClick={() => void fetchAll(project)}
          />
          <Action
            icon="down"
            name={words.names.pull}
            hint={t().status.behind(behind)}
            reason={noBranch || (!upstream && (noServer || t().git.noUpstream(branch ?? "")))}
            count={behind}
            disabled={isOff}
            onClick={() => void pull(project)}
          />
          <Action
            icon="up"
            name={words.names.push}
            hint={upstream ? t().status.ahead(ahead) : words.noUpstreamYet}
            reason={noServer || noBranch}
            count={ahead}
            disabled={isOff}
            onClick={() => void askPush(project.id)}
          />
        </div>
      )}
      {newName !== null && (
        <NewBranch project={project} branch={branch} name={newName} onClose={() => setNewName(null)} />
      )}
      {toPush && <PushDialog project={project} what={toPush} onClose={() => closePush(project.id)} />}
    </header>
  );
}
