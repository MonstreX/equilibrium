import { t } from "@shared/texts";
import type { GitCommit, Project } from "@shared/types";
import { type FormEvent, useRef, useState } from "react";
import { Modal } from "../components/Dialogs";
import { closeError, useView } from "../state";
import { beginBranch } from "./git-work";

interface Props {
  project: Project;
  /** The branch the project is on. */
  branch?: string | null;
  /** Where it begins, if not at the commit that is there now. */
  from?: GitCommit;
  name: string;
  onClose(): void;
}

const newestError = () => useView.getState().errors.at(-1);

/** Asks for the name of a new branch. It stays open if git does not take the name. */
export function NewBranch({ project, branch = null, from, name: first, onClose }: Props) {
  const words = t().gitPanel;
  const [name, setName] = useState(first);
  const problem = useRef<string>(undefined);
  const begin = async (event: FormEvent) => {
    event.preventDefault();
    // What was wrong with the name before says nothing about this one.
    if (problem.current) closeError(problem.current);
    const before = newestError();
    if (await beginBranch(project, name.trim(), from?.hash)) onClose();
    // The user may have changed their mind, too.
    else problem.current = newestError() === before ? undefined : newestError();
  };
  return (
    <Modal title={words.newTitle} onClose={onClose}>
      <form noValidate className="form" onSubmit={(event) => void begin(event)}>
        <input
          className="field"
          data-first-focus
          aria-label={words.newName}
          placeholder={words.newName}
          value={name}
          spellCheck={false}
          onChange={({ target }) => setName(target.value)}
        />
        <p className="git-note">{from ? words.newFromCommit(from.subject) : words.newFrom(branch)}</p>
        <div className="modal__buttons">
          <button type="button" className="button" onClick={onClose}>
            {t().words.cancel}
          </button>
          <button type="submit" className="button button--main" disabled={!name.trim()}>
            {words.create}
          </button>
        </div>
      </form>
    </Modal>
  );
}
