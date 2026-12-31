import type { FileContent, FileDraft } from "@shared/api";
import { t } from "@shared/texts";
import type { AppState, FileTab, Tab } from "@shared/types";
import { create } from "zustand";
import { onlyOpen } from "../chat/forget";
import { ask, bridge, useView } from "../state";
import { Unsent } from "../unsent";
import { editorText } from "./editing";
import { refreshFiles } from "./store";

interface Edit extends FileDraft {
  /** The file has this text already; it is only not read again yet. */
  saved?: boolean;
  /** The user has taken the change back while it was being saved: without the save there is none. */
  undone?: boolean;
}

interface EditsView {
  /** Changed texts; `null` if there is none, and nothing as long as the app has not been asked for one. */
  edits: Record<string, Edit | null>;
  /** Tabs with an open editor. */
  open: Record<string, boolean>;
}

export const useEdits = create<EditsView>(() => ({ edits: {}, open: {} }));

/** The text is kept by the app this long after a change, also if the user goes on typing. */
const KEEP_MS = 500;
const saving = new Set<string>();
const drafts = new Unsent("file", KEEP_MS, {
  send: (tabId) => bridge.invoke("fileDraft", tabId, draftOf(tabId)),
  text: (tabId) => JSON.stringify(draftOf(tabId)),
  putBack: (tabId, text) => {
    const draft: FileDraft | null = JSON.parse(text);
    put(tabId, draft);
    if (draft) openEditor(tabId, true);
  },
});

function draftOf(tabId: string): FileDraft | null {
  const edit = editOf(tabId);
  return edit && !edit.saved ? { text: edit.text, version: edit.version } : null;
}

const editOf = (tabId: string) => useEdits.getState().edits[tabId];

/** Whether the tab holds changes that are not in the file. */
export function isUnsaved({ edits }: EditsView, tab: Tab): boolean {
  if (tab.kind !== "file") return false;
  const edit = edits[tab.id];
  return edit === undefined ? tab.unsaved === true : edit !== null && !edit.saved;
}

function put(tabId: string, edit: Edit | null): void {
  drafts.note(tabId);
  useEdits.setState(({ edits }) => ({ edits: { ...edits, [tabId]: edit } }));
  if (!edit || edit.saved) drafts.now(tabId);
  else drafts.soon(tabId);
}

/** The window is about to go. */
export const keepEdits = (): void => drafts.all();

export function openEditor(tabId: string, open: boolean): void {
  drafts.note(tabId);
  useEdits.setState((view) => ({ open: { ...view.open, [tabId]: open } }));
}

/** Asks the app for what was changed before the start of this window. */
export async function loadEdit(tabId: string): Promise<void> {
  if (editOf(tabId) !== undefined) return;
  const draft = await bridge.invoke("readDraft", tabId);
  if (editOf(tabId) !== undefined) return;
  useEdits.setState(({ edits }) => ({ edits: { ...edits, [tabId]: draft } }));
  // It stays open after the text has been saved.
  if (draft) openEditor(tabId, true);
}

/** The user has changed the text of the editor. `content` is the file as it was read last, if it can be read. */
export function changeText(tabId: string, text: string, content: FileContent | null): void {
  const version = editOf(tabId)?.version ?? content?.version;
  if (version === undefined) return;
  const isAsBefore = content?.version === version && editorText(content.text ?? "") === text;
  // While the file is being written, the text it had is a change against the one it gets.
  if (isAsBefore && saving.has(tabId)) put(tabId, { text, version, undone: true });
  else put(tabId, isAsBefore ? null : { text, version });
}

/** The file has been read again: a text that is the same, or was saved, is no change any more. */
export function settleEdit(tabId: string, content: FileContent): void {
  const edit = editOf(tabId);
  if (!edit) return;
  if (edit.saved) useEdits.setState(({ edits }) => ({ edits: { ...edits, [tabId]: null } }));
  else if (content.kind === "text" && editorText(content.text ?? "") === edit.text) put(tabId, null);
}

/** Writes the text. Returns the new version of the file, or `null` if the user has left it as it is. */
async function write({ id }: FileTab, { text, version }: Edit): Promise<string | null> {
  const result = await bridge.invoke("saveFile", id, text, version);
  if (result.status === "saved") return result.version;
  const agreed = await ask({
    title: t().files.changedTitle,
    text: t().files.changedText,
    action: t().files.changedAction,
  });
  if (!agreed) return null;
  const forced = await bridge.invoke("saveFile", id, text, null);
  return forced.status === "saved" ? forced.version : null;
}

export async function saveEdit(tab: FileTab): Promise<void> {
  const edit = editOf(tab.id);
  if (!edit || edit.saved || saving.has(tab.id)) return;
  saving.add(tab.id);
  let version: string | null = null;
  try {
    version = await write(tab, edit);
  } finally {
    saving.delete(tab.id);
    // The user may have gone on typing meanwhile.
    const now = editOf(tab.id);
    if (version && now) put(tab.id, { text: now.text, version, saved: now.text === edit.text });
    else if (now?.undone) put(tab.id, null);
  }
  if (version) refreshFiles(tab.projectId);
}

export async function dropEdit(tab: FileTab): Promise<void> {
  const agreed =
    !isUnsaved(useEdits.getState(), tab) ||
    (await ask({
      title: t().files.dropTitle,
      text: t().files.dropText,
      action: t().files.drop,
    }));
  if (!agreed) return;
  put(tab.id, null);
  openEditor(tab.id, false);
}

/** What the user has typed stays until the tab is really closed, also while its server is out of reach. */
export function forgetClosed(app: AppState): void {
  const held = drafts.follow(app);
  const { edits, open } = useEdits.getState();
  useEdits.setState({ edits: onlyOpen(edits, held), open: onlyOpen(open, held) });
}

/** Names of the files of a project with changes that would be lost with their tabs. */
export function unsavedIn(projectId: string): string[] {
  const tabs = useView.getState().app?.tabs ?? [];
  const view = useEdits.getState();
  return tabs.filter((tab) => tab.projectId === projectId && isUnsaved(view, tab)).map(({ title }) => title);
}

export function connectEdits(): void {
  bridge.on("state", forgetClosed);
  window.addEventListener("pagehide", keepEdits);
  document.addEventListener("visibilitychange", keepEdits);
}
