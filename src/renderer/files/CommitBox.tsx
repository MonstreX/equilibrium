import type { GitLastCommit } from "@shared/git";
import { t } from "@shared/texts";
import type { Project } from "@shared/types";
import { useEffect, useState } from "react";
import { bridge, showError, showNotice } from "../state";
import { setDraft, useDraft } from "./commit-draft";
import { askPush, commit, useGitWork } from "./git-work";
import { useVersion } from "./store";

function useLastCommit(projectId: string): GitLastCommit | null {
  const version = useVersion(projectId);
  const [last, setLast] = useState<GitLastCommit | null>(null);
  useEffect(() => {
    let isCurrent = version >= 0;
    bridge.invoke("gitLastCommit", projectId).then((read) => {
      if (isCurrent) setLast(read);
    }, showError);
    return () => {
      isCurrent = false;
    };
  }, [projectId, version]);
  return last;
}

interface Props {
  project: Project;
  /** How many files go into the commit. */
  ticked: number;
  /** How many more of them are not in the folder of the project. */
  outside: number;
}

/** The message and the commit. What is typed stays until the commit has succeeded. */
export function CommitBox({ project: { id }, ticked, outside }: Props) {
  const words = t().gitPanel;
  const message = useDraft(id);
  const work = useGitWork((all) => all[id]?.work);
  const last = useLastCommit(id);
  /** The commit the user wants to amend. If there is a newer one meanwhile, that was not meant. */
  const [wanted, setWanted] = useState<string>();
  const cannotAmend = last ? last.isOnServer && words.amendOnServer : words.amendNone;
  const amends = !cannotAmend && wanted === last?.hash ? wanted : undefined;
  const isNothing = ticked + outside === 0 && !amends;
  const reason = (isNothing && words.nothingTicked) || (!message.trim() && words.noMessage) || undefined;

  const amend = (isOn: boolean) => {
    if (!last) return;
    setWanted(isOn ? last.hash : undefined);
    if (isOn && !message.trim()) setDraft(id, last.message);
    if (!isOn && message === last.message) setDraft(id, "");
  };
  const make = async (withPush: boolean) => {
    if (reason) {
      showNotice(reason);
      return;
    }
    if (!(await commit(id, message, amends))) return;
    setDraft(id, "");
    setWanted(undefined);
    if (withPush) await askPush(id);
    else showNotice(words.committed);
  };
  const isOff = work !== undefined || reason !== undefined;
  return (
    <div className="commit-box">
      {outside > 0 && <p className="git-note git-note--warning">{words.outside(outside)}</p>}
      <textarea
        className="field commit-box__message"
        rows={3}
        placeholder={words.message}
        aria-label={words.message}
        value={message}
        readOnly={work === "commit"}
        onChange={({ target }) => setDraft(id, target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || !event.ctrlKey) return;
          event.preventDefault();
          void make(false);
        }}
      />
      <label className="commit-box__amend" title={cannotAmend || words.amendHint}>
        <input
          type="checkbox"
          checked={amends !== undefined}
          disabled={Boolean(cannotAmend)}
          onChange={({ target }) => amend(target.checked)}
        />
        {words.amend}
      </label>
      <div className="commit-box__buttons">
        <button type="button" className="button" disabled={isOff} title={reason} onClick={() => void make(true)}>
          {words.commitAndPush}
        </button>
        <button
          type="button"
          className="button button--main"
          disabled={isOff}
          title={reason ?? "Ctrl+Enter"}
          onClick={() => void make(false)}
        >
          {words.commit}
        </button>
      </div>
    </div>
  );
}
