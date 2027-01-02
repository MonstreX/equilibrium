import type { GitFileChange } from "@shared/git";
import { t } from "@shared/texts";
import { allIn, type Tree, treeOf } from "@shared/tree";
import { useState } from "react";
import { Chevron } from "../components/Chevron";
import { FileIcon } from "../icons/FileIcon";
import { send, useSettings } from "../state";
import { StatusText } from "./FileTree";
import { statusClass, withStatus } from "./status";
import { type Tick, tickOf } from "./ticks";

/** With more changes the folders are closed at first: each open row costs time. */
const MANY = 500;

export type OnTick = (changes: GitFileChange[], isOn: boolean) => void;

interface TickProps {
  label: string;
  /** Nothing if it cannot be ticked. */
  tick: Tick | undefined;
  onTick(isOn: boolean): void;
}

/** Half filled if only a part goes into the commit; a click then takes all of it. */
export function TickBox({ label, tick, onTick }: TickProps) {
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

interface Place {
  projectId: string;
  /** Whose changes they are; `null` for those that are not committed. */
  commit: string | null;
  /** Without it nothing can be ticked. */
  onTick?: OnTick;
  /** With it a click only chooses a file, and the difference does not open in a tab. */
  onChoose?(path: string): void;
  chosen?: string;
}

interface FileProps extends Place {
  change: GitFileChange;
  name: string;
  /** Where it is, if the rows around it do not say it. */
  folder?: string;
}

function FileRow({ projectId, commit, change, name, folder, onTick, onChoose, chosen }: FileProps) {
  const { path, status, dir, staged = "none", lines } = change;
  const open = onChoose ?? ((file: string) => send("openDiff", projectId, commit, file));
  return (
    <div className="changes__row">
      {onTick && <TickBox label={path} tick={staged} onTick={(isOn) => onTick([change], isOn)} />}
      <button
        type="button"
        className="changes__name"
        title={withStatus(path, status)}
        aria-current={path === chosen || undefined}
        onClick={() => open(path)}
      >
        <FileIcon name={path} folder={dir && "closed"} />
        <span className={`git-panel__path${statusClass(status)}`}>{name}</span>
        <StatusText status={status} />
        {folder && <span className="changes__folder">{folder}</span>}
        {lines && (
          <span className="changes__lines">
            <span className="patch__added">+{lines.added}</span>{" "}
            <span className="patch__removed">−{lines.removed}</span>
          </span>
        )}
      </button>
    </div>
  );
}

interface PartProps extends Place {
  tree: Tree<GitFileChange>;
  isOpen(path: string): boolean;
  onFold(path: string): void;
}

function Part({ tree, ...rest }: PartProps) {
  const { projectId, commit, isOpen, onFold, onTick, onChoose, chosen } = rest;
  return (
    <ul className="changes__part">
      {tree.folders.map(({ name, path, tree: inside }) => {
        const changes = allIn(inside);
        return (
          <li key={`${path}/`}>
            <div className="changes__row">
              {onTick && <TickBox label={`${path}/`} tick={tickOf(changes)} onTick={(isOn) => onTick(changes, isOn)} />}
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
          <FileRow {...{ projectId, commit, name, onTick, onChoose, chosen }} change={item} />
        </li>
      ))}
    </ul>
  );
}

interface Props extends Place {
  changes: GitFileChange[];
}

function List({ changes, ...place }: Props) {
  return (
    <ul>
      {changes.map((change) => {
        const path = plain(change);
        const slash = path.lastIndexOf("/");
        return (
          <li key={path} className="changes__item">
            <FileRow
              {...{ change, ...place }}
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

/** Changed files with their folders or one under the other, as the user has chosen. A click on one shows its difference. */
export function ChangeTree({ changes, ...place }: Props) {
  const { changesLook } = useSettings();
  /** The folders that are not as they were at first. */
  const [turned, setTurned] = useState<ReadonlySet<string>>(new Set());
  if (changesLook === "list") return <List changes={changes} {...place} />;
  const fold = (path: string) =>
    setTurned((before) => {
      const next = new Set(before);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  const isShut = changes.length > MANY;
  return <Part tree={treeOf(changes, plain)} isOpen={(path) => turned.has(path) === isShut} onFold={fold} {...place} />;
}
