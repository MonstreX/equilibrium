import type { FileContent, FileDraft } from "@shared/api";
import { serverOf } from "@shared/env";
import { t } from "@shared/texts";
import type { AppState, FileTab, Tab } from "@shared/types";
import { create } from "zustand";
import { onlyOpen } from "../chat/forget";
import { ask, bridge, showError, useView } from "../state";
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
const waiting = new Map<string, number>();
const saving = new Set<string>();
/** The project of every file that is open. */
const places = new Map<string, string>();
/** Files whose server is not connected: their tabs are missing in the state, but nobody has closed them. */
const parted = new Set<string>();
/** Files whose text has not arrived where it is kept. */
const unsent = new Set<string>();

/** The first state of a page comes without an event, so the place is also noted with the first change. */
function note(tabId: string): void {
  const tab = useView.getState().app?.tabs.find(({ id }) => id === tabId);
  if (tab) places.set(tabId, tab.projectId);
}

const editOf = (tabId: string) => useEdits.getState().edits[tabId];

/** Whether the tab holds changes that are not in the file. */
export function isUnsaved({ edits }: EditsView, tab: Tab): boolean {
  if (tab.kind !== "file") return false;
  const edit = edits[tab.id];
  return edit === undefined ? tab.unsaved === true : edit !== null && !edit.saved;
}

function keep(tabId: string): void {
  window.clearTimeout(waiting.get(tabId));
  waiting.delete(tabId);
  if (parted.has(tabId)) {
    unsent.add(tabId);
    return;
  }
  const edit = editOf(tabId);
  const draft = edit && !edit.saved ? { text: edit.text, version: edit.version } : null;
  bridge.invoke("fileDraft", tabId, draft).catch((error) => {
    unsent.add(tabId);
    showError(error);
  });
}

function put(tabId: string, edit: Edit | null): void {
  note(tabId);
  useEdits.setState(({ edits }) => ({ edits: { ...edits, [tabId]: edit } }));
  if (!edit || edit.saved) keep(tabId);
  else if (!waiting.has(tabId)) {
    waiting.set(
      tabId,
      window.setTimeout(() => keep(tabId), KEEP_MS),
    );
  }
}

/** Does not wait for the timers: the window is about to go. */
export function keepEdits(): void {
  for (const tabId of [...waiting.keys()]) keep(tabId);
}

export function openEditor(tabId: string, open: boolean): void {
  note(tabId);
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

/** Tabs of files that are not in the state any more. Returns those that come back with the connection to their server. */
function partedNow({ projects, away = [] }: AppState, open: ReadonlySet<string>): string[] {
  const gone = new Set(projects.filter(({ env }) => away.includes(serverOf(env) ?? "")).map(({ id }) => id));
  for (const [tabId, projectId] of places) if (!open.has(tabId) && !gone.has(projectId)) places.delete(tabId);
  return [...places.keys()].filter((tabId) => !open.has(tabId));
}

/** What the user has typed stays until the tab is really closed, also while its server is out of reach. */
export function forgetClosed(app: AppState): void {
  const { tabs } = app;
  const open = new Set(tabs.map(({ id }) => id));
  for (const tab of tabs) if (tab.kind === "file") places.set(tab.id, tab.projectId);
  const back = [...parted].filter((tabId) => open.has(tabId));
  parted.clear();
  for (const tabId of partedNow(app, open)) {
    parted.add(tabId);
    open.add(tabId);
  }
  for (const tabId of unsent) if (!open.has(tabId)) unsent.delete(tabId);
  for (const [tabId, timer] of waiting) {
    if (open.has(tabId)) continue;
    window.clearTimeout(timer);
    waiting.delete(tabId);
  }
  const { edits, open: editors } = useEdits.getState();
  useEdits.setState({ edits: onlyOpen(edits, open), open: onlyOpen(editors, open) });
  for (const tabId of back) if (unsent.delete(tabId)) keep(tabId);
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
