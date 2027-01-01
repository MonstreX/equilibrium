import { offeredShells, shellEnv } from "@shared/accounts";
import { isServer, usualShell } from "@shared/env";
import { t } from "@shared/texts";
import type { SavedCommand, ShellInfo } from "@shared/types";
import { type FormEvent, useEffect, useState } from "react";
import { envName } from "../accounts";
import { ask, bridge, showError, useView } from "../state";
import { Modal } from "./Dialogs";
import { IconButton } from "./IconButton";

const EMPTY = { name: "", command: "", cwd: "" };

/** For one that is not in the list: its system is hidden or not there now. */
function wordsOf(shell: string): string {
  const env = shellEnv(shell);
  return isServer(env) ? shell.replace(env, envName(env)) : shell.replace(/^wsl:/, "");
}

/** The saved commands of a project: `npm run dev` with its shell and folder. */
export function CommandsDialog({ projectId, onClose }: { projectId: string; onClose(): void }) {
  const project = useView(({ app }) => app?.projects.find(({ id }) => id === projectId));
  const [shells, setShells] = useState<ShellInfo[]>([]);
  const [edited, setEdited] = useState<SavedCommand | null>(null);
  useEffect(() => {
    bridge.invoke("listShells").then(setShells, showError);
  }, []);
  if (!project) return null;
  const { commands } = project;
  const keep = (changed: SavedCommand[]) => bridge.invoke("updateProject", projectId, { commands: changed });

  const save = async (command: SavedCommand) => {
    const known = commands.some(({ id }) => id === command.id);
    await keep(known ? commands.map((one) => (one.id === command.id ? command : one)) : [...commands, command]);
    setEdited(null);
  };
  const remove = async (command: SavedCommand) => {
    const agreed = await ask({
      title: t().commands.deleteTitle(command.name),
      text: command.command,
      action: t().words.delete,
    });
    if (agreed) await keep(commands.filter(({ id }) => id !== command.id));
  };
  const nameOf = (shell: string) => shells.find(({ id }) => id === shell)?.name ?? wordsOf(shell);

  return (
    <Modal title={t().commands.title(project.name)} onClose={onClose}>
      <ul className="command-list">
        {commands.map((command) => (
          <li key={command.id} className="command-list__item">
            <span className="command-list__name">{command.name}</span>
            <code className="command-list__line">{command.command}</code>
            <span className="command-list__place">
              {nameOf(command.shell)} · {command.cwd ?? t().commands.projectFolder}
            </span>
            <span className="command-list__buttons">
              <IconButton icon="edit" label={t().words.edit} onClick={() => setEdited(command)} />
              <IconButton icon="trash" label={t().words.delete} onClick={() => remove(command).catch(showError)} />
            </span>
          </li>
        ))}
      </ul>
      <CommandForm
        key={edited?.id ?? commands.length}
        command={edited}
        shells={offeredShells(shells, project)}
        shell={usualShell(project.env)}
        onSave={(command) => save(command).catch(showError)}
        onCancel={() => setEdited(null)}
      />
    </Modal>
  );
}

interface FormProps {
  /** The command that is changed; without it the form is for a new one. */
  command: SavedCommand | null;
  shells: ShellInfo[];
  shell: string;
  onSave(command: SavedCommand): void;
  onCancel(): void;
}

function CommandForm({ command, shells, shell, onSave, onCancel }: FormProps) {
  const [values, setValues] = useState({ ...EMPTY, shell, ...command });
  const change = (patch: Partial<typeof values>) => setValues((old) => ({ ...old, ...patch }));
  const complete = values.name.trim() && values.command.trim();
  const known = shells.some(({ id }) => id === values.shell);
  const save = (event: FormEvent) => {
    event.preventDefault();
    const cwd = values.cwd.trim();
    onSave({
      id: command?.id ?? crypto.randomUUID(),
      name: values.name.trim(),
      command: values.command.trim(),
      shell: values.shell,
      ...(cwd ? { cwd } : {}),
    });
  };
  return (
    <form className="form form__group" noValidate onSubmit={save}>
      <div className="form__line">
        <input
          className="field"
          aria-label={t().commands.name}
          placeholder={t().commands.namePlaceholder}
          required
          maxLength={200}
          value={values.name}
          onChange={(event) => change({ name: event.target.value })}
        />
        <select
          className="field"
          aria-label={t().commands.shell}
          value={values.shell}
          onChange={(event) => change({ shell: event.target.value })}
        >
          {/* Also cmd in a project of WSL. */}
          {!known && <option value={values.shell}>{wordsOf(values.shell)}</option>}
          {shells.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </div>
      <input
        className="field"
        aria-label={t().commands.line}
        placeholder={t().commands.linePlaceholder}
        required
        spellCheck={false}
        value={values.command}
        onChange={(event) => change({ command: event.target.value })}
      />
      <input
        className="field"
        aria-label={t().commands.folder}
        placeholder={t().commands.folderPlaceholder}
        spellCheck={false}
        value={values.cwd}
        onChange={(event) => change({ cwd: event.target.value })}
      />
      <div className="form__line">
        <button type="submit" className="button button--main" disabled={!complete}>
          {command ? t().words.save : t().words.add}
        </button>
        {command && (
          <button type="button" className="button" onClick={onCancel}>
            {t().words.cancel}
          </button>
        )}
      </div>
    </form>
  );
}
