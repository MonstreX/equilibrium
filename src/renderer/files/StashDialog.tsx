import { t } from "@shared/texts";
import type { Project } from "@shared/types";
import { useState } from "react";
import { Modal } from "../components/Dialogs";
import { stash } from "./git-work";

/** Lays the changes aside, with a few words about them if the user likes. */
export function StashDialog({ project, onClose }: { project: Project; onClose(): void }) {
  const words = t().gitPanel;
  const [message, setMessage] = useState("");
  return (
    <Modal title={words.stashTitle} onClose={onClose}>
      <form
        noValidate
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          onClose();
          void stash(project, message.trim());
        }}
      >
        <p className="git-note">{words.stashHint}</p>
        <input
          className="field"
          data-first-focus
          aria-label={words.stashMessage}
          placeholder={words.stashMessage}
          value={message}
          onChange={({ target }) => setMessage(target.value)}
        />
        <div className="modal__buttons">
          <button type="button" className="button" onClick={onClose}>
            {t().words.cancel}
          </button>
          <button type="submit" className="button button--main">
            {words.stash}
          </button>
        </div>
      </form>
    </Modal>
  );
}
