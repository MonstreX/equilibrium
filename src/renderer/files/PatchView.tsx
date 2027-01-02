import { t } from "@shared/texts";
import type { DiffTab, GitDiff } from "@shared/types";
import { memo, useEffect, useMemo, useState } from "react";
import { CodeLine } from "../code/CodeLine";
import { languageOf } from "../code/language";
import { numbered } from "../code/lines";
import { type Colours, useSides } from "../code/sides";
import { Chevron } from "../components/Chevron";
import { IconButton } from "../components/IconButton";
import { bridge, changeSettings, showError, useLanguage, useSettings } from "../state";
import { countLines, type FilePatch, type Hunk, type PatchLine, parsePatch, sideBySide } from "./patch";
import { openFile, useLiveVersion } from "./store";

/** Files of a large commit are folded: drawing all of them at once would stop the window. */
const MAX_OPEN = 20;
const SIGNS: Record<PatchLine["kind"], string> = { same: " ", added: "+", removed: "−" };

function Cell({ line, number, colours }: { line?: PatchLine; number?: number; colours: Colours }) {
  if (!line) return <span className="patch__cell patch__cell--empty" />;
  return (
    <span className={`patch__cell patch__cell--${line.kind}`}>
      <span className="patch__number">{number}</span>
      <span className="patch__sign">{SIGNS[line.kind]}</span>
      <span className="patch__text">
        <CodeLine text={line.text} tokens={colours.get(line)} />
        {"\n"}
      </span>
    </span>
  );
}

interface HunkProps {
  hunk: Hunk;
  language: string | undefined;
  /** Without it as many as the user has chosen. */
  columns?: 1 | 2;
}

export function HunkView({ hunk, language, columns }: HunkProps) {
  const settings = useSettings();
  const diffColumns = columns ?? settings.diffColumns;
  const { colours, tooLong } = useSides(hunk.lines, language);
  return (
    <div className={`patch__hunk patch__hunk--columns-${diffColumns}`}>
      <p className="patch__title">⋯ {hunk.title}</p>
      {tooLong && <p className="patch__title">{t().changes.noColors}</p>}
      {diffColumns === 1
        ? numbered(hunk.lines).map(({ key, line }) => (
            <Cell key={key} line={line} number={line.fresh ?? line.old} colours={colours} />
          ))
        : numbered(sideBySide(hunk.lines)).map(({ key, line: { left, right } }) => (
            <div key={key} className="patch__row">
              <Cell line={left} number={left?.old} colours={colours} />
              <Cell line={right} number={right?.fresh} colours={colours} />
            </div>
          ))}
    </div>
  );
}

interface FileChangeProps {
  projectId: string;
  file: FilePatch;
  folded: boolean;
}

/** Drawing a large change takes long, and the tab looks for new ones every few seconds. */
const FileChange = memo(function FileChange({ projectId, file, folded }: FileChangeProps) {
  useLanguage();
  const [open, setOpen] = useState(!folded);
  const { path, oldPath, state, binary, hunks } = file;
  return (
    <details className="patch" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="patch__file">
        <Chevron />
        <span className="patch__path">
          {oldPath && `${oldPath} → `}
          {path}
        </span>
        <span className="patch__state">{state === "changed" ? "" : t().changes.states[state]}</span>
        <span className="patch__added">+{countLines(file, "added")}</span>
        <span className="patch__removed">−{countLines(file, "removed")}</span>
        {state !== "removed" && (
          <IconButton
            icon="file"
            label={t().words.open}
            onClick={(event) => {
              // The button is inside of the line that folds the file.
              event.preventDefault();
              openFile(projectId, path).catch(showError);
            }}
          />
        )}
      </summary>
      {binary && <p className="patch__title">{t().changes.binary}</p>}
      {open && numbered(hunks).map(({ key, line }) => <HunkView key={key} hunk={line} language={languageOf(path)} />)}
    </details>
  );
});

function ColumnsButton() {
  const { diffColumns } = useSettings();
  return (
    <IconButton
      icon={diffColumns === 1 ? "twoColumns" : "oneColumn"}
      label={diffColumns === 1 ? t().changes.twoColumns : t().changes.oneColumn}
      onClick={() => changeSettings({ diffColumns: diffColumns === 1 ? 2 : 1 })}
    />
  );
}

/** What the user has to know about the changes that are not shown. */
export function Missing({ diff: { cut, hidden, unread = [] } }: { diff: GitDiff }) {
  return (
    <>
      {(cut || hidden > 0) && (
        <p className="patch__notice" role="status">
          {t().changes.cut}
          {hidden > 0 && t().changes.hidden(hidden)}
        </p>
      )}
      {unread.length > 0 && (
        <p className="patch__notice" role="status">
          {t().changes.unread(unread.join(", "))}
        </p>
      )}
    </>
  );
}

const isSame = (one: GitDiff, other: GitDiff) =>
  one.text === other.text &&
  one.cut === other.cut &&
  one.hidden === other.hidden &&
  one.unread?.join("\n") === other.unread?.join("\n");

/** Changes of a commit or the uncommitted ones. */
export function PatchView({ tab }: { tab: DiffTab }) {
  const { projectId, commit, file } = tab;
  const version = useLiveVersion(projectId);
  const [diff, setDiff] = useState<GitDiff | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // A commit never changes, so it is read only once.
  const reason = commit ? "commit" : version;
  useEffect(() => {
    let current = reason !== "";
    const read = file ? bridge.invoke("gitDiff", projectId, commit, file) : bridge.invoke("gitDiff", projectId, commit);
    read.then(
      (found) => {
        if (!current) return;
        setProblem(null);
        setDiff((before) => (before && isSame(before, found) ? before : found));
      },
      (error: Error) => {
        if (current) setProblem(error.message);
      },
    );
    return () => {
      current = false;
    };
  }, [projectId, commit, file, reason]);
  // The same text keeps what the user has folded and its colours.
  const text = diff?.text ?? "";
  const files = useMemo(() => parsePatch(text), [text]);

  return (
    <section className="file-view" aria-label={t().git.changes}>
      <header className="file-view__bar">
        <span className="file-view__path">{commit ? t().git.commit(commit.slice(0, 8)) : t().changes.uncommitted}</span>
        <ColumnsButton />
      </header>
      <div className="file-view__content">
        {problem && <p className="patch__notice">{problem}</p>}
        {diff && <Missing diff={diff} />}
        {diff && files.length === 0 && !diff.unread?.length && <p className="hint">{t().changes.none}</p>}
        {files.map((change) => (
          // A file taken out of the index but not from the disk is there twice.
          <FileChange
            key={`${change.state} ${change.path}`}
            projectId={projectId}
            file={change}
            folded={files.length > MAX_OPEN && !file}
          />
        ))}
      </div>
    </section>
  );
}
