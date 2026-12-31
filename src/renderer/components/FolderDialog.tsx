import { t } from "@shared/texts";
import type { EnvId } from "@shared/types";
import { type FormEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { envName } from "../accounts";
import { bridge, closeError, showError } from "../state";
import { Modal } from "./Dialogs";

interface Props {
  env: EnvId;
  /** The folder to begin with, otherwise the home folder. */
  start?: string;
  /** What the main button does with the folder. */
  action: string;
  onChoose(path: string): void;
  onClose(): void;
}

/** Chooses a folder inside a WSL system or on a server; Windows has its own dialog for its folders. */
export function FolderDialog({ env, start = "", action, onChoose, onClose }: Props) {
  const [folder, setFolder] = useState<{ path: string; dirs: string[] } | null>(null);
  const [typed, setTyped] = useState("");
  /** Number of the last request, and whether the user has edited the path since then. */
  const request = useRef(0);
  const edited = useRef(false);
  const field = useRef<HTMLInputElement>(null);
  /** What went wrong here before. It means nothing any more once the user is in another folder or has left. */
  const problems = useRef<string[]>([]);
  const forgetProblems = useCallback(() => {
    for (const problem of problems.current.splice(0)) closeError(problem);
  }, []);
  useEffect(() => forgetProblems, [forgetProblems]);

  const open = useCallback(
    (path: string, orHome = false) => {
      const id = ++request.current;
      edited.current = false;
      // The folder is chosen at once, its content may take a while.
      if (path) setTyped(path);
      bridge.invoke("listEnvDirs", env, path).then(
        (result) => {
          if (id !== request.current) return;
          if (orHome || path) forgetProblems();
          setFolder(result);
          if (!edited.current) setTyped(result.path);
        },
        (error: Error) => {
          problems.current.push(error.message);
          showError(error);
          // Without any list there would be no way to go on by clicks.
          if (!orHome || !path || id !== request.current) return;
          const isTyped = edited.current;
          open("");
          edited.current = isTyped;
        },
      );
    },
    [env, forgetProblems],
  );
  // The place to begin with counts only once.
  const first = useRef(start);
  useEffect(() => open(first.current, true), [open]);
  // What the user types next replaces the path that has just arrived instead of going on with it.
  useLayoutEffect(() => {
    if (folder && !edited.current && document.activeElement === field.current) field.current?.select();
  }, [folder]);

  const base = folder?.path.replace(/\/+$/, "") ?? "";
  const go = (event: FormEvent) => {
    event.preventDefault();
    open(typed || "/");
  };
  const choose = () => {
    onChoose(typed);
    onClose();
  };

  return (
    <Modal title={t().folder.title(envName(env))} onClose={onClose}>
      <form noValidate className="form__line" onSubmit={go}>
        <input
          ref={field}
          className="field"
          aria-label={t().folder.path}
          value={typed}
          spellCheck={false}
          onChange={(event) => {
            edited.current = true;
            setTyped(event.target.value);
          }}
        />
        <button type="submit" className="button">
          {t().folder.go}
        </button>
      </form>
      <ul className="folder-list" aria-busy={!folder}>
        {base && (
          <li>
            <button type="button" className="menu__item" onClick={() => open(base.replace(/\/[^/]*$/, "") || "/")}>
              ..
            </button>
          </li>
        )}
        {folder?.dirs.map((name) => (
          <li key={name}>
            <button type="button" className="menu__item" onClick={() => open(`${base}/${name}`)}>
              {name}
            </button>
          </li>
        ))}
      </ul>
      <div className="modal__buttons">
        <button type="button" className="button" onClick={onClose}>
          {t().words.cancel}
        </button>
        <button type="button" className="button button--main" disabled={!typed} onClick={choose}>
          {action}
        </button>
      </div>
    </Modal>
  );
}
