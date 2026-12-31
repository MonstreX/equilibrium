import { aboutAgent } from "@shared/agents";
import type { SavedSession } from "@shared/api";
import { projectsBeside } from "@shared/machines";
import { t } from "@shared/texts";
import type { AppState, EnvId, Project } from "@shared/types";
import { type FormEvent, useState } from "react";
import type { OlderPart } from "../chains";
import type { Worker } from "../choices";
import { deleteSession, putInArchive, renameSession } from "../sessions";
import { copyText, showError, useView } from "../state";
import { Modal } from "./Dialogs";
import { MenuGroup, MenuItem } from "./Menu";

export interface ItemsProps {
  app: AppState;
  /** None if the folder of the conversation is no project. */
  project: Project | undefined;
  one: SavedSession;
  /** What other agents have done before in the same chat. */
  older: OlderPart[];
  onLook(): void;
  onRename(): void;
  /** `null`: it is gone. */
  onChange(patch: Partial<SavedSession> | null, left?: string[]): void;
}

/** There is a project that could take the work of a conversation in this environment. */
export const canHandOver = ({ projects }: AppState, env: EnvId): boolean =>
  projectsBeside(projects, env).some(({ inactive }) => !inactive);

/** Shows the page on which it is handed over, in the window that has the list. */
export function askHandOver(one: SavedSession, project: Project | undefined, to?: Worker): void {
  const { env, provider, sessionId, place, folder, title } = one;
  const past = { projectId: project?.id, env, folder, provider, sessionId, place, title };
  const chosen = to && { provider: to.provider, accountId: to.account?.id };
  useView.setState(({ session }) => ({ session: session && { ...session, handOver: { past, to: chosen } } }));
}

/** What can be done with a saved conversation besides going on with it. */
export function ConversationItems(props: ItemsProps) {
  const { app, project, one, older, onLook, onRename, onChange } = props;
  const { sessionId, isArchived } = one;
  const { keeps } = aboutAgent(one.provider);
  return (
    <>
      <MenuGroup>
        <MenuItem icon="search" onSelect={onLook}>
          {t().past.look}
        </MenuItem>
        {canHandOver(app, one.env) && (
          <MenuItem icon="forward" onSelect={() => askHandOver(one, project)}>
            {t().past.handOver}
          </MenuItem>
        )}
      </MenuGroup>
      <MenuGroup>
        {keeps.includes("rename") && (
          <MenuItem icon="edit" onSelect={onRename}>
            {t().past.rename}
          </MenuItem>
        )}
        <MenuItem icon="copy" onSelect={() => copyText(sessionId)}>
          {t().past.copyId}
        </MenuItem>
      </MenuGroup>
      <MenuGroup>
        {keeps.includes("archive") && (
          <MenuItem
            icon={isArchived ? "undo" : "archive"}
            onSelect={() => putInArchive(one, !isArchived).then(() => onChange({ isArchived: !isArchived }), showError)}
          >
            {isArchived ? t().past.fromArchive : t().past.toArchive}
          </MenuItem>
        )}
        {keeps.includes("remove") && (
          <MenuItem
            icon="trash"
            onSelect={() => deleteSession(one, older).then((left) => left && onChange(null, left), showError)}
          >
            {t().past.delete}
          </MenuItem>
        )}
      </MenuGroup>
    </>
  );
}

interface RenameProps extends Pick<ItemsProps, "one" | "onChange"> {
  onClose(): void;
}

export function RenameDialog({ one, onChange, onClose }: RenameProps) {
  const [title, setTitle] = useState(one.title);
  const save = (event: FormEvent) => {
    event.preventDefault();
    const name = title.trim();
    onClose();
    renameSession(one, name).then(() => onChange({ title: name }), showError);
  };
  return (
    <Modal title={t().past.renameTitle} onClose={onClose}>
      <form className="form" noValidate onSubmit={save}>
        <input
          className="field"
          aria-label={t().past.name}
          data-first-focus
          maxLength={200}
          value={title}
          onFocus={(event) => event.target.select()}
          onChange={(event) => setTitle(event.target.value)}
        />
        <div className="modal__buttons">
          <button type="button" className="button" onClick={onClose}>
            {t().words.cancel}
          </button>
          <button type="submit" className="button button--main" disabled={!title.trim()}>
            {t().words.save}
          </button>
        </div>
      </form>
    </Modal>
  );
}
