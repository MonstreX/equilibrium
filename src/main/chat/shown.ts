import { mergeItem, timed } from "@shared/chat";
import { isTaskTool } from "@shared/tasks";
import type { ChatInfo, ChatItem, TabState } from "@shared/types";
import type { Store } from "../store";
import { keepTasks } from "./kept";
import { type Chat, type ChatEvents, forWindow } from "./opened";
import { TabStates } from "./tab-state";

/** Text grows by a few letters at a time; the window gets it in larger pieces. */
const BATCH_MS = 40;

const WORKS: ChatInfo["status"][] = ["working", "attention"];
/** Nothing an agent has done. */
const OTHERS: ChatItem["type"][] = ["user", "notice", "limit", "account", "agent"];

/** Changes what is seen of the chats, and tells the window about it. */
export class Shown {
  private readonly tabStates = new TabStates();

  constructor(
    private readonly store: Store,
    private readonly events: ChatEvents,
    /** Nobody wants to hear of the state of a chat that is being closed. */
    private readonly isOpen: (tabId: string) => boolean,
  ) {}

  states(): Record<string, TabState> {
    return this.tabStates.all();
  }

  forget(tabId: string): void {
    this.tabStates.forget(tabId);
  }

  setItems(tabId: string, chat: Chat, items: ChatItem[]): void {
    chat.items = items;
    keepTasks(this.store, tabId, items);
    chat.changed.clear();
    this.events.reset(tabId, items.map(forWindow), chat.past.isLeft);
  }

  setItem(tabId: string, chat: Chat, item: ChatItem, isOld = false): void {
    chat.items = mergeItem(chat.items, timed(chat.items, item, isOld ? undefined : Date.now()));
    if (!isOld) this.events.said?.(tabId, item);
    if (isTaskTool(item)) keepTasks(this.store, tabId, chat.items);
    chat.changed.add(item.id);
    chat.timer ??= setTimeout(() => this.flush(tabId, chat), BATCH_MS);
  }

  setInfo(tabId: string, chat: Chat, patch: Partial<ChatInfo>, isCutOff = false): void {
    if (patch.status && !WORKS.includes(patch.status) && WORKS.includes(chat.info.status)) this.noteEnd(chat);
    // What an agent has started ends with it.
    Object.assign(chat.info, patch, chat.agent ? {} : { background: undefined });
    this.flush(tabId, chat);
    if (!this.isOpen(tabId)) return;
    this.events.info({ ...chat.info });
    const changed = this.tabStates.change(tabId, chat.info, chat.items, isCutOff);
    if (changed) this.events.state(tabId, changed.state, changed.acted);
  }

  /** The time of an item is that of its beginning, and the last one may have grown for minutes. */
  private noteEnd(chat: Chat): void {
    const last = chat.items.findLastIndex(({ type }) => !OTHERS.includes(type));
    // Without anything after the message it would be the answer before.
    if (last < chat.items.findLastIndex((item) => item.type === "user" && !item.queued)) return;
    if (last < 0) return;
    const item = { ...chat.items[last], until: Date.now() };
    chat.items = chat.items.with(last, item);
    chat.changed.add(item.id);
  }

  private flush(tabId: string, chat: Chat): void {
    clearTimeout(chat.timer);
    chat.timer = undefined;
    if (chat.changed.size === 0) return;
    // In the order they have here: the window puts a new item behind those it has got before.
    for (const item of chat.items) if (chat.changed.has(item.id)) this.events.item(tabId, forWindow(item));
    chat.changed.clear();
  }
}
