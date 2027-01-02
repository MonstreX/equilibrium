import { create } from "zustand";
import { bridge, send, showError } from "../state";
import { draftOf, setDraft } from "./commit-draft";

interface Writing {
  /** The chat whose agent writes. */
  tabId: string;
  /** Another one after a stop is another writing. */
  id: string;
}

/** Where an agent writes the message of a commit right now, by project. */
const useWriting = create<Record<string, Writing | undefined>>(() => ({}));
export const useIsWriting = (projectId: string): boolean => useWriting((all) => all[projectId] !== undefined);

/** The fields that are on the screen. */
const fields = new Map<string, HTMLTextAreaElement>();

export function showField(projectId: string, field: HTMLTextAreaElement | null): void {
  if (field) fields.set(projectId, field);
  else fields.delete(projectId);
}

/** As if it had been typed over what was there, so Ctrl+Z takes it back. */
function typeOver(field: HTMLTextAreaElement, text: string): boolean {
  const { activeElement } = document;
  field.focus({ preventScroll: true });
  // A window over the page holds the focus, and the text would go into that.
  if (document.activeElement !== field) return false;
  field.select();
  const isDone = document.execCommand("insertText", false, text);
  if (activeElement !== field && activeElement instanceof HTMLElement) activeElement.focus({ preventScroll: true });
  return isDone;
}

function put(projectId: string, text: string): void {
  const field = fields.get(projectId);
  if (field && typeOver(field, text)) return;
  // Without the field nothing could bring back what was typed, so it stays below.
  setDraft(projectId, [text, draftOf(projectId)].filter((part) => part.trim()).join("\n\n"));
}

export function stopWriting(projectId: string): void {
  const writing = useWriting.getState()[projectId];
  if (!writing) return;
  useWriting.setState({ [projectId]: undefined });
  send("chatDescribeStop", writing.tabId);
}

export async function writeMessage(projectId: string, tabId: string, amends: boolean): Promise<void> {
  const id = crypto.randomUUID();
  const isWanted = () => useWriting.getState()[projectId]?.id === id;
  useWriting.setState({ [projectId]: { tabId, id } });
  try {
    const text = await bridge.invoke("chatDescribe", tabId, { kind: "commit", ...(amends && { amends }) });
    if (isWanted()) put(projectId, text);
  } catch (error) {
    if (isWanted()) showError(error as Error);
  } finally {
    if (isWanted()) useWriting.setState({ [projectId]: undefined });
  }
}
