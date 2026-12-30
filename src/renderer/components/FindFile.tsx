import { t } from "@shared/texts";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { openFile } from "../files/store";
import { FileIcon } from "../icons/FileIcon";
import { splitPath } from "../paths";
import { bridge, closeFindFile, showError, useView } from "../state";
import { Modal } from "./Dialogs";

/** The files that fit, and for which words: the answer to the last ones may still be on its way. */
interface Found {
  query: string | null;
  files: string[];
}

function useFiles(projectId: string, query: string): Found {
  const [found, setFound] = useState<Found>({ query: null, files: [] });
  useEffect(() => {
    let isCurrent = true;
    const show = (files: string[]) => {
      if (isCurrent) setFound({ query, files });
    };
    bridge.invoke("searchFiles", projectId, query).then(show, (error) => {
      show([]);
      if (isCurrent) showError(error);
    });
    return () => {
      isCurrent = false;
    };
  }, [projectId, query]);
  return found;
}

function Search({ projectId }: { projectId: string }) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const found = useFiles(projectId, query.trim());
  const isOld = found.query !== query.trim();
  const open = (path: string | undefined) => {
    if (path === undefined) return;
    closeFindFile();
    openFile(projectId, path).catch(showError);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = Math.min(Math.max(index + step, 0), Math.max(found.files.length - 1, 0));
    setIndex(next);
    list.current?.children[next]?.scrollIntoView({ block: "nearest" });
  };
  return (
    <form
      className="form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        // Not a file that fits only what was typed before.
        if (!isOld) open(found.files[index]);
      }}
    >
      <input
        className="field"
        aria-label={t().findFile.search}
        placeholder={t().findFile.search}
        data-first-focus
        value={query}
        onKeyDown={onKeyDown}
        onChange={(event) => {
          setQuery(event.target.value);
          setIndex(0);
        }}
      />
      <ul className="folder-list" ref={list} aria-label={t().findFile.files}>
        {found.files.map((path, place) => {
          const [start, end] = splitPath(path);
          return (
            <li key={path}>
              <button
                type="button"
                className="menu__item menu__action find-file__one"
                aria-current={place === index || undefined}
                title={path}
                onClick={() => open(path)}
              >
                <FileIcon name={end} />
                <span className="project__path">
                  <span className="project__path-start">{start}</span>
                  <span className="project__path-end">{end}</span>
                </span>
              </button>
            </li>
          );
        })}
        {found.files.length === 0 && <li className="remark">{isOld ? t().findFile.searching : t().findFile.none}</li>}
      </ul>
    </form>
  );
}

/** A file of a project by its name, also in WSL. */
export function FindFile() {
  const projectId = useView((view) => view.findFile);
  if (!projectId) return null;
  return (
    <Modal title={t().findFile.title} look="list" onClose={closeFindFile}>
      <Search projectId={projectId} />
    </Modal>
  );
}
