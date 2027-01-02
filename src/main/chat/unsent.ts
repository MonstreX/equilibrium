import { randomUUID } from "node:crypto";
import { isQueued } from "@shared/chat";
import type { ChatImage, ChatItem, ChatTab } from "@shared/types";
import type { Store } from "../store";
import type { ChatMessage } from "./agent";
import { letGo } from "./held";
import { joinTexts, nameTab, taken, takenNow } from "./kept";
import type { Chat, ChatEvents } from "./opened";
import type { Shown } from "./shown";

/** Messages between the text field and the agent: whatever happens to it, nothing the user has written is lost. */
export class Unsent {
  constructor(
    private readonly store: Store,
    private readonly shown: Shown,
    private readonly events: Pick<ChatEvents, "returned">,
  ) {}

  /** The start of an agent takes a while, and the app may fail meanwhile: the message is shown and saved at once. */
  keep(tab: ChatTab, chat: Chat, { id, text, images }: ChatMessage): void {
    chat.unsent.add(id);
    const item: ChatItem = { id, type: "user", text, ...(images.length > 0 ? { images } : {}), queued: true };
    this.shown.setItem(tab.id, chat, item);
    this.store.update(() => (tab.waiting = [...(tab.waiting ?? []), { id, text }]));
    nameTab(this.store, tab, chat.provider.name, text);
  }

  /** Whether no agent had it yet. */
  drop(tab: ChatTab, chat: Chat, id: string): boolean {
    const isOwn = chat.unsent.delete(id);
    taken(this.store, tab, (other) => other === id);
    const rest = chat.items.filter((item) => item.id !== id);
    this.shown.setItems(tab.id, chat, rest);
    return isOwn;
  }

  /** The agent gets it now. `joins`: it goes into the answer that is under way. */
  passed(tab: ChatTab, chat: Chat, id: string, joins: boolean): void {
    letGo(chat, [id]);
    const item = chat.items.find((one) => one.id === id);
    if (!item || !isQueued(item)) return;
    // Between two turns the agent rests for a moment, though it has not come to the messages in its queue.
    const others = tab.waiting?.some((other) => other.id !== id && !chat.unsent.has(other.id));
    const isBegun = chat.info.status === "idle" && !others;
    this.shown.setItem(tab.id, chat, isBegun ? takenNow(item) : { ...item, joins });
  }

  /** They do not go into the answer that is under way after all. */
  waits(tabId: string, chat: Chat, ids: string[]): void {
    const joining = chat.items.filter((item) => isQueued(item) && item.joins && ids.includes(item.id));
    for (const item of joining) this.shown.setItem(tabId, chat, { ...item, joins: false } as ChatItem);
  }

  /** Takes a message out of the queue of the agent. There is none if the agent has begun with it. */
  private async takeOut(tab: ChatTab, chat: Chat, id: string) {
    const { agent } = chat;
    const item = chat.items.find((one) => one.id === id);
    if (!agent?.takeBack || !item || !isQueued(item) || chat.unsent.has(id)) return undefined;
    const back = await agent.takeBack([id]);
    // Whoever has ended it meanwhile has seen to its queue.
    if (!back.includes(id) || chat.agent !== agent) return undefined;
    if (chat.carrier?.id === id) chat.carrier = undefined;
    this.drop(tab, chat, id);
    return { text: item.text, images: item.images ?? [] };
  }

  /** Takes a message out of the queue of the agent, to be sent once more. */
  async fetch(tab: ChatTab, chat: Chat, id: string): Promise<ChatMessage | undefined> {
    const own = await this.takeOut(tab, chat, id);
    if (!own) return undefined;
    // Claude Code leaves out a message whose number it has seen before.
    const message = { id: randomUUID(), ...own };
    this.keep(tab, chat, message);
    return message;
  }

  /** The user goes on writing a message that waits. If no agent has it yet, this is done at once, also during a start. */
  async change(tab: ChatTab, chat: Chat, id: string): Promise<void> {
    const early = chat.unsent.has(id) && chat.items.filter(isQueued).find((one) => one.id === id);
    if (early) {
      letGo(chat, [id]);
      this.drop(tab, chat, id);
    }
    const own = early ? { text: early.text, images: early.images ?? [] } : await this.takeOut(tab, chat, id);
    if (own) this.takeBack(tab, own);
  }

  /** What the agent has not taken goes back to the text field. `isLast`: there will be no next agent. */
  giveBack(tabId: string, chat: Chat, isLast: boolean): void {
    const tab = this.store.state.tabs.find(({ id }) => id === tabId);
    if (tab?.kind !== "chat") return;
    // The next agent gets what no agent has had yet.
    const isKept = ({ id }: { id: string }) => chat.unsent.has(id) && !isLast;
    const kept = tab.waiting?.filter(isKept) ?? [];
    const waiting = tab.waiting?.filter((message) => !isKept(message)) ?? [];
    if (waiting.length === 0) return;
    const text = joinTexts(...waiting.map((message) => message.text));
    const isWaiting = ({ id }: ChatItem) => waiting.some((message) => message.id === id);
    const images = chat.items.flatMap((item) => (item.type === "user" && isWaiting(item) && item.images) || []);
    this.store.update(() => (tab.waiting = kept.length > 0 ? kept : undefined));
    const rest = chat.items.filter((item) => !isWaiting(item));
    if (rest.length < chat.items.length) {
      this.shown.setItems(tabId, chat, rest);
      this.takeBack(tab, { text, images });
    } else this.store.update(() => (tab.draft = joinTexts(text, tab.draft)));
  }

  /** The message goes back to the text field. Until the new state comes, the window knows only its own draft. */
  takeBack(tab: ChatTab, message: { text: string; images: ChatImage[] }): void {
    this.events.returned(tab.id, message);
    this.store.update(() => (tab.draft = joinTexts(message.text, tab.draft)));
  }
}
