import type { Described } from "@shared/git";
import { create } from "zustand";
import { bridge, send, showError } from "../state";
import { draftOf, setDraft } from "./commit-draft";

interface Writing {
  /** The chat whose agent writes. */
  tabId: string;
  /** Another one after a stop is another writing. */
  id: string;
}

/** Where an agent writes a text right now: for the message of a commit that is the project. */
const useWriting = create<Record<string, Writing | undefined>>(() => ({}));
export const useIsWriting = (place: string): boolean => useWriting((all) => all[place] !== undefined);

/** The fields for messages that are on the screen, by project. */
const fields = new Map<string, HTMLTextAreaElement>();

export function showField(projectId: string, field: HTMLTextAreaElement | null): void {
  if (field) fields.set(projectId, field);
  else fields.delete(projectId);
}

/** As if it had been typed over what was there, so Ctrl+Z takes it back. `false`: it could not be typed. */
export function typeOver(field: HTMLTextAreaElement | HTMLInputElement | null, text: string): boolean {
  if (!field) return false;
  const { activeElement } = document;
  field.focus({ preventScroll: true });
  // A window over the page holds the focus, and the text would go into that.
  if (document.activeElement !== field) return false;
  field.select();
  const isDone = document.execCommand(text ? "insertText" : "delete", false, text);
  if (activeElement !== field && activeElement instanceof HTMLElement) activeElement.focus({ preventScroll: true });
  return isDone || field.value === text;
}

/** Puts the message of a commit into its field. */
export function putMessage(projectId: string, text: string): void {
  if (typeOver(fields.get(projectId) ?? null, text)) return;
  // Without the field nothing could bring back what was typed, so it stays below.
  setDraft(projectId, [text, draftOf(projectId)].filter((part) => part.trim()).join("\n\n"));
}

export function stopWriting(place: string): void {
  const writing = useWriting.getState()[place];
  if (!writing) return;
  useWriting.setState({ [place]: undefined });
  send("chatDescribeStop", writing.tabId);
}

/** Has the agent of a chat write a text. It does one at a time, so another one of it ends. */
export async function haveWritten(
  place: string,
  tabId: string,
  what: Described,
  put: (text: string) => void,
): Promise<void> {
  for (const [other, writing] of Object.entries(useWriting.getState()))
    if (writing?.tabId === tabId) stopWriting(other);
  const id = crypto.randomUUID();
  const isWanted = () => useWriting.getState()[place]?.id === id;
  useWriting.setState({ [place]: { tabId, id } });
  try {
    const text = await bridge.invoke("chatDescribe", tabId, what);
    if (isWanted()) put(text);
  } catch (error) {
    if (isWanted()) showError(error as Error);
  } finally {
    if (isWanted()) useWriting.setState({ [place]: undefined });
  }
}
