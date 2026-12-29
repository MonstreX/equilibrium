import { pathsOf } from "@shared/env";
import type { FileEntry, Project } from "@shared/types";
import { type ReactNode, useEffect, useState } from "react";
import { Chevron } from "../components/Chevron";
import { FileIcon } from "../icons/FileIcon";
import { bridge, showError } from "../state";
import { dragFiles } from "./drag";
import { statusClass, statusOf, statusText, withStatus } from "./status";
import { openFile, toggleFolder, useFiles, useVersion } from "./store";

const NO_FOLDERS: string[] = [];

/** The colour of the name in words, for those who do not see it. */
export function StatusText({ status }: { status: string | undefined }) {
  return status && <span className="visually-hidden">{statusText(status)}</span>;
}

interface Props {
  project: Project;
  /** Path of the folder inside the project; an empty one is the project itself. */
  path: string;
}

/** Content of one folder; the folders in it are read when they are opened. */
export function FolderContent({ project, path }: Props) {
  const { id } = project;
  const version = useVersion(id);
  const [entries, setEntries] = useState<FileEntry[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let current = version >= 0;
    bridge.invoke("listDir", id, path).then(
      (list) => {
        if (!current) return;
        setProblem(null);
        setEntries(list);
      },
      (error: Error) => {
        if (current) setProblem(error.message);
      },
    );
    return () => {
      current = false;
    };
  }, [id, path, version]);
  if (problem) return <p className="side-panel__note side-panel__note--problem">{problem}</p>;
  return (
    <ul className="file-tree" aria-busy={!entries}>
      {entries?.map((entry) => (
        <Entry key={entry.name} project={project} entry={entry} />
      ))}
    </ul>
  );
}

/** As long as the movement in `file-tree.css`. */
const UNFOLD_MS = 140;

/** Unfolds what is in a folder, and keeps it until it is folded up again. */
function Unfolding({ open, children }: { open: boolean; children: ReactNode }) {
  const [shown, setShown] = useState(open);
  // A folder that was open before the list came into view stands there at once.
  const [still, setStill] = useState(open);
  useEffect(() => {
    if (open) return setShown(true);
    setStill(false);
    const timer = setTimeout(() => setShown(false), UNFOLD_MS);
    return () => clearTimeout(timer);
  }, [open]);
  if (!open && !shown) return null;
  const state = open ? (still ? "still" : "open") : "closing";
  return (
    <div className={`file-tree__folder file-tree__folder--${state}`} inert={!open}>
      {children}
    </div>
  );
}

function Entry({ project, entry }: { project: Project; entry: FileEntry }) {
  const { name, path, dir, ignored } = entry;
  const open = useFiles((view) => (view.expanded[project.id] ?? NO_FOLDERS).includes(path));
  // After a change of the case alone, git goes on with the old name.
  const known = useFiles((view) =>
    statusOf(view.status[project.id], path, { dir, anyCase: pathsOf(project.env).anyCase }),
  );
  // Whatever is in the list exists: "deleted" says here that it was taken out of git.
  const status = ignored && (!known || known === "D") ? "!" : known;
  const select = () => {
    if (dir) toggleFolder(project.id, path);
    else openFile(project.id, path).catch(showError);
  };
  return (
    <li>
      <button
        type="button"
        className="file-tree__entry"
        aria-expanded={dir ? open : undefined}
        title={withStatus(path, status)}
        draggable
        onDragStart={(event) => dragFiles(event.dataTransfer, [path])}
        onClick={select}
      >
        {dir ? <Chevron /> : <span className="file-tree__no-arrow" />}
        <FileIcon name={name} folder={dir ? (open ? "open" : "closed") : undefined} />
        <span className={`file-tree__name${statusClass(status)}`}>{name}</span>
        <StatusText status={status} />
      </button>
      {dir && (
        <Unfolding open={open}>
          <FolderContent project={project} path={path} />
        </Unfolding>
      )}
    </li>
  );
}
