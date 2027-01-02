import { graphOf } from "@shared/commit-graph";
import type { GitHistory, GitHistoryCommit, GitHistoryQuery } from "@shared/git";
import { t } from "@shared/texts";
import type { Project } from "@shared/types";
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { IconButton } from "../components/IconButton";
import { MenuItem, MenuList } from "../components/Menu";
import { bridge, copyText, showError } from "../state";
import { CommitDetails } from "./CommitDetails";
import { CommitText } from "./CommitText";
import { Graph } from "./Graph";
import { NewBranch } from "./NewBranch";
import { useFiles, useVersion } from "./store";

const PAGE = 100;
/** The whole history is searched, so not with every letter. */
const TYPED_MS = 300;

function useHistory(projectId: string, { count, isAll, words }: GitHistoryQuery): GitHistory | null {
  const version = useVersion(projectId);
  const [history, setHistory] = useState<GitHistory | null>(null);
  useEffect(() => {
    let isCurrent = version >= 0;
    bridge.invoke("gitHistory", projectId, { count, isAll, words }).then((read) => {
      if (isCurrent) setHistory(read);
    }, showError);
    return () => {
      isCurrent = false;
    };
  }, [projectId, version, count, isAll, words]);
  return history;
}

/** What the user looks for, a moment after the last letter. */
function useSettled(text: string): string {
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(text), TYPED_MS);
    return () => window.clearTimeout(timer);
  }, [text]);
  return settled;
}

/** The arrows go from commit to commit, and what is chosen goes with them. */
function walk(event: KeyboardEvent<HTMLElement>): void {
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (!step) return;
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>(".commit-row")];
  const next = rows[rows.indexOf(event.target as HTMLElement) + step];
  event.preventDefault();
  next?.focus();
  next?.click();
}

interface ListProps {
  commits: GitHistoryCommit[];
  /** In the results of a search the commits between them are missing. */
  hasLines: boolean;
  chosen: string | null;
  onChoose(commit: GitHistoryCommit): void;
  onMenu(commit: GitHistoryCommit, row: HTMLElement): void;
}

function List({ commits, hasLines, chosen, onChoose, onMenu }: ListProps) {
  const rows = useMemo(() => (hasLines ? graphOf(commits) : []), [commits, hasLines]);
  return (
    <fieldset className="commit-rows" aria-label={t().gitPanel.tabs.commits} onKeyDown={walk}>
      {commits.map((commit, index) => (
        <button
          key={commit.hash}
          type="button"
          className="commit-row"
          aria-pressed={commit.hash === chosen}
          title={`${commit.isLocal ? `${t().gitPanel.notPushed}\n` : ""}${commit.subject}`}
          onClick={() => onChoose(commit)}
          onContextMenu={(event) => {
            event.preventDefault();
            onMenu(commit, event.currentTarget);
          }}
        >
          <Graph row={rows[index]} />
          <CommitText commit={commit} refs={commit.refs} isLocal={commit.isLocal} />
        </button>
      ))}
    </fieldset>
  );
}

/** The history with the lines of the branches. A chosen commit is shown below. */
export function Commits({ project }: { project: Project }) {
  const words = t().gitPanel;
  const isAll = useFiles((view) => view.allBranches);
  const chosen = useFiles((view) => view.chosenCommit[project.id] ?? null);
  const [typed, setTyped] = useState("");
  const wanted = useSettled(typed.trim());
  /** The whole list is read again, so it has no gaps after a new commit. */
  const [count, setCount] = useState(PAGE);
  const history = useHistory(project.id, { count, isAll, words: wanted });
  /** That of the menu, and where a new branch is to begin. */
  const [meant, setMeant] = useState<GitHistoryCommit | null>(null);
  const [begins, setBegins] = useState<GitHistoryCommit | null>(null);
  const menu = useRef<HTMLDivElement>(null);
  const choose = (hash: string | null) =>
    useFiles.setState(({ chosenCommit }) => ({ chosenCommit: { ...chosenCommit, [project.id]: hash } }));
  const itemsOf = (commit: GitHistoryCommit | null | undefined) =>
    commit && (
      <>
        <MenuItem icon="copy" onSelect={() => copyText(commit.hash)}>
          {words.copyHash}
        </MenuItem>
        <MenuItem icon="branch" onSelect={() => setBegins(commit)}>
          {words.branchFrom}
        </MenuItem>
      </>
    );
  return (
    <>
      <div className="changes__bar">
        <input
          type="search"
          className="field commit-search"
          placeholder={words.findCommit}
          aria-label={words.findCommit}
          value={typed}
          spellCheck={false}
          onChange={({ target }) => setTyped(target.value)}
        />
        <IconButton
          icon="branch"
          label={words.allBranches}
          aria-pressed={isAll}
          onClick={() => useFiles.setState({ allBranches: !isAll })}
        />
      </div>
      <div className="changes__list">
        {history?.commits.length === 0 && <p className="git-note">{wanted ? words.noSuchCommit : words.amendNone}</p>}
        <List
          commits={history?.commits ?? []}
          hasLines={!wanted}
          chosen={chosen}
          onChoose={({ hash }) => choose(hash)}
          onMenu={(commit, row) => {
            setMeant(commit);
            menu.current?.showPopover({ source: row });
          }}
        />
        {history?.hasMore && (
          <button type="button" className="button" onClick={() => setCount(count + PAGE)}>
            {t().changes.more}
          </button>
        )}
      </div>
      <MenuList ref={menu}>{itemsOf(meant)}</MenuList>
      {chosen && (
        <CommitDetails
          project={project}
          hash={chosen}
          items={itemsOf(history?.commits.find(({ hash }) => hash === chosen))}
          onClose={() => choose(null)}
        />
      )}
      {begins && <NewBranch project={project} from={begins} name="" onClose={() => setBegins(null)} />}
    </>
  );
}
