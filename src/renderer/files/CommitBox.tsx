import type { GitLastCommit } from "@shared/git";
import { t } from "@shared/texts";
import type { Project } from "@shared/types";
import { useCallback, useState } from "react";
import { showNotice } from "../state";
import { putMessage, showField, stopWriting } from "./agent-message";
import { setDraft, useDraft } from "./commit-draft";
import { askPush, commit, useGitWork } from "./git-work";
import { useLastCommit } from "./last-commit";
import { MessageButton } from "./MessageButton";

interface Props {
  project: Project;
  /** How many files go into the commit. */
  ticked: number;
  /** How many more of them are not in the folder of the project. */
  outside: number;
  /** How many files of a merge are still to solve; nothing if there is none. */
  merging?: { conflicts: number };
}

/** Why the last commit cannot be amended, if so. */
function amendOff(last: GitLastCommit | null | undefined, isMerging: boolean): string | undefined {
  const words = t().gitPanel;
  if (isMerging) return words.isMerging;
  if (!last) return words.amendNone;
  return last.isOnServer ? words.amendOnServer : undefined;
}

/** The message and the commit. What is typed stays until the commit has succeeded. */
export function CommitBox({ project: { id }, ticked, outside, merging }: Props) {
  const words = t().gitPanel;
  const message = useDraft(id);
  const work = useGitWork((all) => all[id]?.work);
  const last = useLastCommit(id);
  /** The commit the user wants to amend. If there is a newer one meanwhile, that was not meant. */
  const [wanted, setWanted] = useState<string>();
  const cannotAmend = amendOff(last, merging !== undefined);
  const amends = !cannotAmend && wanted === last?.hash ? wanted : undefined;
  const nothing = ticked + outside === 0 && !amends ? words.nothingTicked : undefined;
  const missing = nothing ?? (message.trim() ? undefined : words.noMessage);
  // Git has words of its own for a merge, and it is a commit also if all files are as they were.
  const unsolved = merging?.conflicts ? words.conflicts(merging.conflicts) : undefined;
  const reason = merging ? unsolved : missing;

  const fieldRef = useCallback((field: HTMLTextAreaElement | null) => showField(id, field), [id]);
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
    stopWriting(id);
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
      <div className="commit-box__field">
        <textarea
          ref={fieldRef}
          className="field commit-box__message"
          rows={3}
          placeholder={merging ? words.mergeMessage : words.message}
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
        <MessageButton
          projectId={id}
          place={id}
          label={words.agentWrites}
          what={{ kind: "commit", amends: amends !== undefined }}
          reason={merging ? words.mergeHasWords : nothing}
          put={(text) => putMessage(id, text)}
        />
      </div>
      <label className="commit-box__amend" title={cannotAmend ?? words.amendHint}>
        <input
          type="checkbox"
          checked={amends !== undefined}
          disabled={cannotAmend !== undefined}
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
