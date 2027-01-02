import { randomUUID } from "node:crypto";
import { shownBy } from "@shared/pictures";
import { t } from "@shared/texts";
import type { ChatItem, PageTab, Tab } from "@shared/types";
import type { ShownPages } from "../chat/shown-pages";
import type { Store } from "../store";
import type { CoreHandlers } from "./dispatch";
import { openOnce } from "./tabs";

/** Pages that agents have shown in chats, in tabs of their own. */
export class ShownPageDesk {
  constructor(
    private readonly store: Store,
    private readonly pages: ShownPages,
    private readonly itemsOf: (tabId: string) => Promise<ChatItem[]>,
  ) {}

  handlers(): Pick<CoreHandlers, "openPage" | "readPage"> {
    return {
      openPage: (tabId, itemId) => this.open(tabId, itemId),
      readPage: async (tabId) => {
        const tab = this.store.tab(tabId);
        return tab.kind === "page" ? this.pages.read(tab.file) : null;
      },
    };
  }

  /** Tabs have been closed, or the app has just started. */
  async tidy(): Promise<void> {
    const used = () => this.store.state.tabs.flatMap((tab) => (tab.kind === "page" ? [tab.file] : []));
    await this.pages.tidy(used).catch((error: Error) => console.error(`Shown pages: ${error.message}`));
  }

  private async open(tabId: string, itemId: string): Promise<Tab> {
    const chat = this.store.tab(tabId);
    if (chat.kind !== "chat") throw new Error(t().common.notChat);
    const item = (await this.itemsOf(tabId)).find(({ id }) => id === itemId);
    const input = item?.type === "tool" && shownBy(item) === "page" ? item.input : {};
    if (typeof input.html !== "string") throw new Error(t().chat.pictures.pageGone);
    const title = typeof input.title === "string" && input.title.trim() ? input.title : t().chat.pictures.page;
    return this.pages.keep(input.html, (file) => {
      const tab: PageTab = { id: randomUUID(), projectId: chat.projectId, kind: "page", title, file };
      return openOnce(this.store, tab, (other) => other.kind === "page" && other.file === file);
    });
  }
}
