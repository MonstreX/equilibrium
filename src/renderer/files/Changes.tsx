import type { GitFileChange } from "@shared/git";
import { t } from "@shared/texts";
import { allIn, type Tree, treeOf } from "@shared/tree";
import type { GitStatus, Project } from "@shared/types";
import { useState } from "react";
import { Chevron } from "../components/Chevron";
import { IconButton } from "../components/IconButton";
import { FileIcon } from "../icons/FileIcon";
import { ask, bridge, changeSettings, send, showError, useSettings } from "../state";
import { CommitBox } from "./CommitBox";
import { StatusText } from "./FileTree";
import { statusClass, withStatus } from "./status";
import { loadStatus } from "./store";
import { isAlone, type Tick, tickOf, withWanted } from "./ticks";

/** With more changes the folders are closed at first: each open row costs time. */
const MANY = 500;

type OnTick = (changes: GitFileChange[], isOn: boolean) => void;

interface TickProps {
  label: string;
  /** Nothing if it cannot be ticked. */
  tick: Tick | undefined;
  onTick(isOn: boolean): void;
}

/** Half filled if only a part goes into the commit; a click then takes all of it. */
function TickBox({ label, tick, onTick }: TickProps) {
  return (
    <input
      type="checkbox"
      className="changes__tick"
      aria-label={label}
      title={t().gitPanel.ticks[tick ?? "none"]}
      disabled={!tick}
      checked={tick === "all"}
      ref={(box) => {
        if (box) box.indeterminate = tick === "part";
      }}
      onChange={() => onTick(tick !== "all")}
    />
  );
}

interface FileProps {
  projectId: string;
  change: GitFileChange;
  name: string;
  /** Where it is, if the rows around it do not say it. */
  folder?: string;
  onTick: OnTick;
}

function FileRow({ projectId, change, name, folder, onTick }: FileProps) {
  const { path, status, dir, staged = "none" } = change;
  return (
    <div className="changes__row">
      <TickBox label={path} tick={staged} onTick={(isOn) => onTick([change], isOn)} />
      <button
        type="button"
        className="changes__name"
        title={withStatus(path, status)}
        onClick={() => send("openDiff", projectId, null, path)}
      >
        <FileIcon name={path} folder={dir && "closed"} />
        <span className={`git-panel__path${statusClass(status)}`}>{name}</span>
        <StatusText status={status} />
        {folder && <span className="changes__folder">{folder}</span>}
      </button>
    </div>
  );
}

interface PartProps {
  projectId: string;
  tree: Tree<GitFileChange>;
  isOpen(path: string): boolean;
  onFold(path: string): void;
  onTick: OnTick;
}

function Part({ tree, ...rest }: PartProps) {
  const { projectId, isOpen, onFold, onTick } = rest;
  return (
    <ul className="changes__part">
      {tree.folders.map(({ name, path, tree: inside }) => {
        const changes = allIn(inside);
        return (
          <li key={`${path}/`}>
            <div className="changes__row">
              <TickBox label={`${path}/`} tick={tickOf(changes)} onTick={(isOn) => onTick(changes, isOn)} />
              <button
                type="button"
                className="changes__name"
                aria-expanded={isOpen(path)}
                title={path}
                onClick={() => onFold(path)}
              >
                <Chevron />
                <FileIcon name={name} folder={isOpen(path) ? "open" : "closed"} />
                <span className="changes__text">{name}</span>
              </button>
            </div>
            {isOpen(path) && <Part tree={inside} {...rest} />}
          </li>
        );
      })}
      {tree.leaves.map(({ name, item }) => (
        <li key={name}>
          <FileRow {...{ projectId, name, onTick }} change={item} />
        </li>
      ))}
    </ul>
  );
}

function List({ projectId, changes, onTick }: { projectId: string; changes: GitFileChange[]; onTick: OnTick }) {
  return (
    <ul>
      {changes.map((change) => {
        const path = plain(change);
        const slash = path.lastIndexOf("/");
        return (
          <li key={path} className="changes__item">
            <FileRow
              {...{ projectId, change, onTick }}
              name={path.slice(slash + 1)}
              folder={path.slice(0, Math.max(slash, 0))}
            />
          </li>
        );
      })}
    </ul>
  );
}

/** Git writes a new repository inside of this one with a slash at the end. */
const plain = ({ path }: GitFileChange) => path.replace(/\/$/, "");

/** The changes with what the user has just ticked: it is shown at once, and goes back if git refuses. */
function useTicks(projectId: string, changes: GitFileChange[]) {
  const [wanted, setWanted] = useState<ReadonlyMap<string, boolean>>(new Map());
  const tick: OnTick = async (files, isOn) => {
    const [only] = files;
    const words = t().gitPanel;
    if (files.length === 1 && only.status === "U" && isOn) {
      const question = { title: words.solvedTitle(only.path), text: words.solvedText, action: words.solved };
      if (!(await ask(question))) return;
    }
    const paths = files.filter((file) => files.length === 1 || !isAlone(file)).map(({ path }) => path);
    const mine = new Map(paths.map((path) => [path, isOn]));
    setWanted((before) => new Map([...before, ...mine]));
    await bridge.invoke("gitStage", projectId, paths, isOn).catch(showError);
    await loadStatus(projectId);
    // Unless another click has come meanwhile for the same file.
    setWanted((now) => new Map([...now].filter(([path, state]) => mine.get(path) !== state)));
  };
  return { shown: withWanted(changes, wanted), tick };
}

/** What differs from the last commit, and what of it goes into the next one. */
export function Changes({ project, status }: { project: Project; status: GitStatus }) {
  const words = t().gitPanel;
  const { changesLook } = useSettings();
  const { shown, tick } = useTicks(project.id, status.changes);
  /** The folders that are not as they were at first. */
  const [turned, setTurned] = useState<ReadonlySet<string>>(new Set());
  const isShut = shown.length > MANY;
  const fold = (path: string) =>
    setTurned((before) => {
      const next = new Set(before);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  const ticked = shown.filter(({ staged }) => staged).length;
  const isTree = changesLook === "tree";
  return (
    <>
      <div className="changes__bar">
        <TickBox label={words.tickAll} tick={tickOf(shown)} onTick={(isOn) => tick(shown, isOn)} />
        <h3 className="changes__count">{words.ticked(ticked, shown.length)}</h3>
        {shown.length > 0 && (
          <button type="button" className="button" onClick={() => send("openDiff", project.id, null)}>
            {t().changes.showAll}
          </button>
        )}
        <IconButton
          icon={isTree ? "queue" : "folder"}
          label={isTree ? words.asList : words.asTree}
          onClick={() => changeSettings({ changesLook: isTree ? "list" : "tree" })}
        />
      </div>
      <div className="changes__list">
        {shown.length === 0 && <p className="git-note">{t().changes.none}</p>}
        {isTree ? (
          <Part
            projectId={project.id}
            tree={treeOf(shown, plain)}
            isOpen={(path) => turned.has(path) === isShut}
            onFold={fold}
            onTick={tick}
          />
        ) : (
          <List projectId={project.id} changes={shown} onTick={tick} />
        )}
      </div>
      <CommitBox project={project} ticked={ticked} outside={status.stagedOutside ?? 0} />
    </>
  );
}
