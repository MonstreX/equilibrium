import { t } from "@shared/texts";
import type { AppState, ChatImage, ChatTab } from "@shared/types";
import { ask, useView } from "../state";
import { draftOf, setDraft } from "./store";

/** As many as one message takes. */
const MOST_PICTURES = 20;

/** The chat the user has seen last in each project. */
const shown = new Map<string, string>();

function see({ tabs, activeTabs }: AppState): void {
  for (const [projectId, tabId] of Object.entries(activeTabs)) {
    if (tabs.some(({ id, kind }) => id === tabId && kind === "chat")) shown.set(projectId, tabId);
  }
}

export function connectLastChats(): void {
  useView.subscribe(({ app }, before) => {
    if (app && app !== before.app) see(app);
  });
}

/** Where something for the chat goes: the one that was seen last in the project, else the last one of its tabs. */
export function chatOf({ tabs }: Pick<AppState, "tabs">, projectId: string, last = shown.get(projectId)) {
  const chats = tabs.filter((tab): tab is ChatTab => tab.kind === "chat" && tab.projectId === projectId);
  return chats.find(({ id }) => id === last) ?? chats.at(-1);
}

/** Something is wanted for a chat, but the project has none. */
export async function withoutChat(projectId: string): Promise<void> {
  const { noChat, noChatText, newChat } = t().picking;
  if (!(await ask({ title: noChat, text: noChatText, action: newChat }))) return;
  useView.setState({ session: { page: "new", projectId } });
}

export function checkRoom(tabId: string): void {
  if (draftOf(tabId).images.length >= MOST_PICTURES) throw new Error(t().picking.tooMany(MOST_PICTURES));
}

/** Puts a picture into the field of a chat, after those that are there. */
export function addPicture(tabId: string, image: ChatImage): void {
  checkRoom(tabId);
  setDraft(tabId, { images: [...draftOf(tabId).images, image] });
}
