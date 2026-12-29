import { accountFor, accountsOf, isOpenIn } from "@shared/accounts";
import { aboutAgent } from "@shared/agents";
import type { SavedSession } from "@shared/api";
import { t } from "@shared/texts";
import type { AppState, Project } from "@shared/types";
import { type FormEvent, useState } from "react";
import { startAccount } from "../accounts";
import { deleteSession, openSession, putInArchive, renameSession, type Way } from "../sessions";
import { copyText, showError, useView } from "../state";
import { AccountRows } from "./AccountItems";
import { Modal } from "./Dialogs";
import { MenuGroup, MenuItem } from "./Menu";

export interface ItemsProps extends Way {
  app: AppState;
  /** None if the folder of the conversation is no project. */
  project: Project | undefined;
  one: SavedSession;
  onLook(): void;
  onRename(): void;
  /** `null`: it is gone. */
  onChange(patch: Partial<SavedSession> | null): void;
  /** The list has done its work. */
  onDone(): void;
}

/** There is a project that could take the work. */
export const canHandOver = ({ projects }: AppState): boolean => projects.some(({ inactive }) => !inactive);

export function askHandOver(one: SavedSession, project: Project | undefined): void {
  const { env, provider, sessionId, place, folder, title } = one;
  useView.setState({ handOverOf: { projectId: project?.id, env, folder, provider, sessionId, place, title } });
}

/** Another account of the same agent. */
function Accounts({ app, project, one, from, onDone }: ItemsProps & { project: Project }) {
  const accounts = accountsOf(app, project, one.provider);
  if (accounts.length < 2) return null;
  // The account the conversation has now in its tab, or the one a click would take.
  const tab = app.tabs.find((tab) => isOpenIn(tab, one.sessionId)) ?? app.tabs.find(({ id }) => id === from);
  const isWork = tab?.kind === "chat" || tab?.kind === "terminal";
  const current = isWork ? accountFor(app, tab, one.provider) : startAccount(app, project, one.provider);
  return (
    <MenuGroup title={t().past.under}>
      <AccountRows
        accounts={accounts}
        current={current}
        onSelect={(account) => {
          openSession(one, { from }, account.id).catch(showError);
          onDone();
        }}
      />
    </MenuGroup>
  );
}

/** What can be done with a saved conversation besides going on with it. */
export function ConversationItems(props: ItemsProps) {
  const { app, project, one, onLook, onRename, onChange, onDone } = props;
  const { sessionId, isArchived } = one;
  const { keeps } = aboutAgent(one.provider);
  return (
    <>
      {project && <Accounts {...props} project={project} />}
      <MenuGroup>
        <MenuItem icon="search" onSelect={onLook}>
          {t().past.look}
        </MenuItem>
        {canHandOver(app) && (
          <MenuItem
            icon="forward"
            onSelect={() => {
              onDone();
              askHandOver(one, project);
            }}
          >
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
            onSelect={() => deleteSession(one).then((isDeleted) => isDeleted && onChange(null), showError)}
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
