import type { GitBranch, GitBranches } from "@shared/git";
import { t } from "@shared/texts";
import { allIn, type Tree, treeOf } from "@shared/tree";
import type { Project } from "@shared/types";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { Chevron } from "../components/Chevron";
import { closeMenu, Menu } from "../components/Menu";
import { FileIcon } from "../icons/FileIcon";
import { Icon } from "../icons/Icon";
import { goToBranch } from "./git-work";

/** With more of them in one place the folders are closed at first. */
const MANY = 40;

interface PartProps {
  tree: Tree<GitBranch>;
  isOpen(path: string): boolean;
  onFold(path: string): void;
  onChoose(branch: GitBranch, item: HTMLElement): void;
}

function Part({ tree, isOpen, onFold, onChoose }: PartProps) {
  return (
    <ul className="branches__part">
      {tree.folders.map(({ name, path, tree: inside }) => (
        <li key={`${path}/`}>
          <button type="button" className="branches__row" aria-expanded={isOpen(path)} onClick={() => onFold(path)}>
            <Chevron />
            <FileIcon name={name} folder={isOpen(path) ? "open" : "closed"} />
            <span className="branches__name">{name}</span>
          </button>
          {isOpen(path) && <Part {...{ tree: inside, isOpen, onFold, onChoose }} />}
        </li>
      ))}
      {tree.leaves.map(({ name, item }) => (
        <li key={name}>
          <button
            type="button"
            className="branches__row"
            title={item.remote ? `${item.remote}/${item.name}` : item.name}
            aria-current={item.current}
            onClick={({ currentTarget }) => onChoose(item, currentTarget)}
          >
            <span className="branches__mark">{item.current && <Icon name="check" />}</span>
            <span className="branches__name">{name}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** The arrows go through the field and all rows; right and left open and close a folder. */
function walk(event: KeyboardEvent<HTMLElement>): void {
  const { key, currentTarget } = event;
  const target = event.target as HTMLElement;
  const step = { ArrowDown: 1, ArrowUp: -1 }[key];
  if (step) {
    const stops = [...currentTarget.querySelectorAll<HTMLElement>("input, button")];
    event.preventDefault();
    stops[stops.indexOf(target) + step]?.focus();
    return;
  }
  const isOpen = target.getAttribute("aria-expanded");
  if ((key === "ArrowRight" && isOpen === "false") || (key === "ArrowLeft" && isOpen === "true")) target.click();
}

/** The branches of this computer first, then those of each server, as far as their names have the wanted words. */
function placesOf({ branches, remotes }: GitBranches, wanted: string) {
  return [undefined, ...remotes].flatMap((remote) => {
    const here = branches.filter((one) => one.remote === remote);
    const found = here.filter(({ name }) => name.toLowerCase().includes(wanted));
    if (found.length === 0) return [];
    return [{ remote, tree: treeOf(found, ({ name }) => name), isShut: here.length > MANY }];
  });
}

interface Props {
  project: Project;
  known: GitBranches;
  /** With what the user has looked for in vain. */
  onNew(name: string): void;
}

function Branches({ project, known, onNew }: Props) {
  const words = t().gitPanel;
  const [query, setQuery] = useState("");
  /** The folders that are not as they were at first. */
  const [turned, setTurned] = useState<ReadonlySet<string>>(new Set());
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => field.current?.focus(), []);
  const wanted = query.trim().toLowerCase();
  const places = placesOf(known, wanted);
  const found = places.flatMap(({ tree }) => allIn(tree));
  const choose = (branch: GitBranch, item: HTMLElement) => {
    closeMenu(item);
    if (!branch.current) void goToBranch(project, branch);
  };
  const turn = (path: string) =>
    setTurned((before) => {
      const next = new Set(before);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  /** Enter goes only where no other branch can be meant. */
  const meant = found.find(({ name }) => name === query.trim()) ?? (found.length === 1 ? found[0] : undefined);
  return (
    <fieldset className="branches" onKeyDown={walk}>
      <input
        ref={field}
        type="search"
        className="field"
        placeholder={words.findBranch}
        aria-label={words.findBranch}
        value={query}
        spellCheck={false}
        onChange={({ target }) => setQuery(target.value)}
        onKeyDown={({ key, currentTarget }) => {
          if (key === "Enter" && wanted && meant) choose(meant, currentTarget);
        }}
      />
      <div className="branches__list">
        {places.map(({ remote, tree, isShut }) => {
          const title = remote ? words.onServer(remote) : words.here;
          const keyOf = (path: string) => `${remote ?? ""}:${path}`;
          return (
            <section key={remote ?? ""} aria-label={title}>
              <h4 className="branches__title">{title}</h4>
              <Part
                tree={tree}
                isOpen={(path) => wanted !== "" || turned.has(keyOf(path)) === isShut}
                onFold={(path) => turn(keyOf(path))}
                onChoose={choose}
              />
            </section>
          );
        })}
        {found.length === 0 && <p className="branches__title">{words.noneFound}</p>}
      </div>
      <button
        type="button"
        className="branches__row branches__new"
        onClick={({ currentTarget }) => {
          closeMenu(currentTarget);
          onNew(found.length === 0 ? query.trim() : "");
        }}
      >
        <Icon name="plus" />
        <span className="branches__name">{words.newBranch}</span>
      </button>
    </fieldset>
  );
}

/** The branch the project is on; a click shows all of them as a tree. */
export function BranchMenu({ branch, ...rest }: Props & { branch: string | null }) {
  const name = branch ?? t().changes.noBranch;
  return (
    <Menu
      label={t().files.branchIs(name)}
      className="git-head__branch"
      look="menu branches-menu"
      icon={
        <>
          <Icon name="branch" />
          <span className="git-head__name">{name}</span>
          <Chevron />
        </>
      }
    >
      <Branches {...rest} />
    </Menu>
  );
}
