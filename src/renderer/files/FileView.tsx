import type { FileContent } from "@shared/api";
import { isServer } from "@shared/env";
import { perLanguage, t } from "@shared/texts";
import type { FileTab } from "@shared/types";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { CodeLine } from "../code/CodeLine";
import { MAX_COLOURED, useHighlight } from "../code/highlight";
import { languageOf } from "../code/language";
import { numbered } from "../code/lines";
import { IconButton } from "../components/IconButton";
import { onLinux } from "../host";
import { bridge, send, showError, useSettings, useView } from "../state";
import { useFileFacts } from "../status/facts";
import { useTheme } from "../theme";
import { Document, isDocument, LookSwitch, useSource } from "./Document";
import { Editor } from "./Editor";
import { editorText } from "./editing";
import { changeText, dropEdit, isUnsaved, loadEdit, openEditor, saveEdit, settleEdit, useEdits } from "./edits";
import { lineShown, useFiles, useLiveVersion, useVersion } from "./store";

const sizeFormat = perLanguage((language) => new Intl.NumberFormat(language, { maximumFractionDigits: 1 }));

function Text({ tab, text }: { tab: FileTab; text: string }) {
  const theme = useTheme();
  const { wrapLines } = useSettings();
  const asked = useFiles((view) => view.lines[tab.id]);
  const [wanted, setWanted] = useState<number>();
  const list = useRef<HTMLOListElement>(null);
  const tokens = useHighlight(text, languageOf(tab.path), theme.syntax);
  useEffect(() => {
    if (!asked) return;
    setWanted(asked);
    list.current?.children[asked - 1]?.scrollIntoView({ block: "center" });
    // The next time the tab is opened, it stays where it is.
    lineShown(tab.id);
  }, [asked, tab.id]);
  return (
    <ol className={`file-view__text${wrapLines ? " file-view__text--wrapped" : ""}`} ref={list}>
      {numbered(text.replace(/\n$/, "").split(/\r?\n/)).map(({ key, line }) => (
        <li key={key} className={`file-view__line${key + 1 === wanted ? " file-view__line--wanted" : ""}`}>
          <CodeLine text={line} tokens={tokens?.[key]} />
          {"\n"}
        </li>
      ))}
    </ol>
  );
}

/** Whether the file can also be shown formatted. A very long one would stop the window. */
const hasLook = ({ path }: FileTab, { text }: FileContent) =>
  isDocument(path) && text !== undefined && text.length <= MAX_COLOURED;

function Content({ tab, content }: { tab: FileTab; content: FileContent }) {
  const megabytes = t().files.megabytes(sizeFormat().format(content.size / 1_000_000));
  const source = useSource(tab.id);
  if (content.kind === "text") {
    const text = content.text ?? "";
    return hasLook(tab, content) && !source ? <Document tab={tab} text={text} /> : <Text tab={tab} text={text} />;
  }
  if (content.kind === "image") return <img className="file-view__image" src={content.dataUrl} alt={tab.title} />;
  if (content.kind === "binary") return <p className="hint">{t().files.notText(megabytes)}</p>;
  return <p className="hint">{t().files.tooLarge(megabytes)}</p>;
}

/** The file as it is on the disk, read again whenever it may have changed. */
function useContent({ projectId, path }: FileTab) {
  const [content, setContent] = useState<FileContent | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const version = useVersion(projectId);
  const live = useLiveVersion(projectId);
  // A picture may have megabytes, so it is read again only when something has happened.
  const reason = content?.kind === "image" ? `${version}` : live;
  useEffect(() => {
    let current = reason !== "";
    bridge.invoke("readFile", projectId, path).then(
      (read) => {
        if (!current) return;
        setProblem(null);
        // The same text keeps its colours and the place it is scrolled to.
        setContent((before) => (JSON.stringify(before) === JSON.stringify(read) ? before : read));
      },
      (error: Error) => {
        if (current) setProblem(error.message);
      },
    );
    return () => {
      current = false;
    };
  }, [projectId, path, reason]);
  return { content, problem };
}

/** The text of the editor, or nothing while the file is only shown. */
function useEditing(tab: FileTab, content: FileContent | null) {
  const edit = useEdits((view) => view.edits[tab.id]);
  const isOpen = useEdits((view) => view.open[tab.id] ?? false);
  useEffect(() => {
    loadEdit(tab.id).catch(showError);
  }, [tab.id]);
  useEffect(() => {
    if (content) settleEdit(tab.id, content);
  }, [tab.id, content]);
  const canEdit = edit !== undefined && content?.editable === true;
  const text = edit?.text ?? (isOpen && canEdit ? editorText(content?.text ?? "") : undefined);
  const isStale = !!edit && !edit.saved && content !== null && content.version !== edit.version;
  return { canEdit, text, isStale };
}

function EditButtons({ tab }: { tab: FileTab }) {
  const unsaved = useEdits((view) => isUnsaved(view, tab));
  return (
    <>
      <IconButton
        icon="save"
        label={t().words.save}
        title={`${t().words.save} (Ctrl+S)`}
        className="icon-button--main"
        disabled={!unsaved}
        onClick={() => saveEdit(tab).catch(showError)}
      />
      <IconButton
        icon={unsaved ? "undo" : "check"}
        label={unsaved ? t().files.drop : t().files.endEdit}
        onClick={() => dropEdit(tab).catch(showError)}
      />
    </>
  );
}

/** The programs of this computer do not reach the files of a server. */
function OutsideButtons({ tab: { projectId, path } }: { tab: FileTab }) {
  const env = useView(({ app }) => app?.projects.find(({ id }) => id === projectId)?.env);
  if (env && isServer(env)) return null;
  return (
    <>
      <IconButton
        icon="external"
        label={t().files.openInEditor}
        onClick={() => send("openInEditor", projectId, path)}
      />
      <IconButton
        icon="folder"
        label={onLinux() ? t().files.revealOnLinux : t().files.reveal}
        onClick={() => send("revealFile", projectId, path)}
      />
    </>
  );
}

/** What the user should know about the file besides its text. */
function noteOf(content: FileContent | null, isStale: boolean, isLost: boolean): string | null {
  if (isLost) return t().files.lost;
  if (isStale) return t().files.stale;
  if (content?.kind === "text" && !content.editable) return t().files.notUtf8;
  return (content?.text?.length ?? 0) > MAX_COLOURED ? t().files.noColors : null;
}

/** Shows a file and lets the user change its text. */
export function FileView({ tab }: { tab: FileTab }) {
  const { path } = tab;
  const { content, problem } = useContent(tab);
  useFileFacts(content);
  const { canEdit, text, isStale } = useEditing(tab, content);
  const isEdited = text !== undefined;
  const note = noteOf(content, isStale, isEdited && problem !== null);
  const onKeyDown = (event: KeyboardEvent) => {
    if (!isEdited || event.code !== "KeyS" || !event.ctrlKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    saveEdit(tab).catch(showError);
  };

  return (
    <section className="file-view" aria-label={t().files.fileIs(path)} onKeyDown={onKeyDown}>
      <header className="file-view__bar">
        <span className="file-view__path">{path}</span>
        {note && <span className="file-view__note">{note}</span>}
        {content && !isEdited && hasLook(tab, content) && <LookSwitch tabId={tab.id} />}
        {isEdited && <EditButtons tab={tab} />}
        {canEdit && !isEdited && !problem && (
          <IconButton icon="edit" label={t().files.edit} onClick={() => openEditor(tab.id, true)} />
        )}
        <OutsideButtons tab={tab} />
      </header>
      <div className="file-view__frame">
        <div className={`file-view__content${isEdited ? " file-view__content--edited" : ""}`}>
          {isEdited && <Editor tab={tab} text={text} onChange={(changed) => changeText(tab.id, changed, content)} />}
          {!isEdited && problem && <p className="hint">{problem}</p>}
          {!isEdited && !problem && content && <Content tab={tab} content={content} />}
        </div>
      </div>
    </section>
  );
}
