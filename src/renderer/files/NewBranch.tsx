import { t } from "@shared/texts";
import type { Project } from "@shared/types";
import { type FormEvent, useRef, useState } from "react";
import { Modal } from "../components/Dialogs";
import { closeError, useView } from "../state";
import { beginBranch } from "./git-work";

interface Props {
  project: Project;
  /** Where it begins. */
  branch: string | null;
  name: string;
  onClose(): void;
}

/** Asks for the name of a new branch. It stays open if git does not take the name. */
export function NewBranch({ project, branch, name: first, onClose }: Props) {
  const words = t().gitPanel;
  const [name, setName] = useState(first);
  const problem = useRef<string>(undefined);
  const begin = async (event: FormEvent) => {
    event.preventDefault();
    // What was wrong with the name before says nothing about this one.
    if (problem.current) closeError(problem.current);
    if (await beginBranch(project, name.trim())) onClose();
    else problem.current = useView.getState().errors.at(-1);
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
        <p className="git-note">{words.newFrom(branch)}</p>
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
