import type { SwitchHow, SwitchResult } from "@shared/api";
import type { SessionWorker } from "@shared/session-choice";
import { t } from "@shared/texts";
import type { ChatTab, TabState } from "@shared/types";
import type { Chats } from "../chat/chats";
import type { Store } from "../store";
import type { Handlers } from "./dispatch";

/** Nothing of the agent would be cut off. An agent that has failed or ended does not finish anything any more. */
const RESTS: (TabState | undefined)[] = [undefined, "idle", "exited", "error"];

interface Desk {
  /** Makes the conversations of the project common with an account. */
  shareWith(projectId: string, accountId: string, merge?: boolean): Promise<SwitchResult>;
  /** Waits for other changes of this project and this account, and lets none begin meanwhile. */
  whenFree(projectId: string, accountId: string, work: () => Promise<void>): Promise<void>;
  /** Changes the account of one tab. The same conversation goes on under it. */
  switchTab(tabId: string, accountId: string): Promise<SwitchResult>;
}

/** Changes who goes on with the conversation of a chat, at once or as soon as the agent has finished. */
export class ChatSwitch {
  /** Chats that are being changed, and whether an answer may be cut off for it. */
  private readonly due = new Map<string, boolean>();

  constructor(
    private readonly store: Store,
    private readonly chats: Pick<Chats, "states" | "exchange" | "hold" | "release">,
    private readonly desk: Desk,
    private readonly tell: (problem: string) => void,
  ) {}

  handlers() {
    return {
      chatSwitch: (tabId, to, how) => this.switch(tabId, to, how ?? {}),
      chatStay: (tabId) => this.forget(this.chat(tabId)),
    } satisfies Partial<Handlers>;
  }

  /** The agent may have finished, and another one is wanted then. */
  tabState(tabId: string, state: TabState): void {
    const tab = this.store.state.tabs.find(({ id }) => id === tabId);
    if (tab?.kind !== "chat" || !tab.switchTo || !RESTS.includes(state)) return;
    this.goOn(tab).catch((error: Error) => this.tell(error.message));
  }

  /** The agent ends at once: it would take the next message out of its queue, and this belongs to the next one. */
  private async goOn(tab: ChatTab, stop = false): Promise<void> {
    const { id, projectId, switchTo: wanted } = tab;
    if (!wanted?.accountId) return;
    const isUnderWay = this.due.has(id);
    this.due.set(id, stop || this.due.get(id) === true);
    if (isUnderWay) return;
    try {
      // Before the chat is held: the change under way may be waiting for this very chat.
      await this.desk.whenFree(projectId, wanted.accountId, async () => {
        // The user may have cancelled, or the agent has begun with the next message.
        if (!tab.switchTo || !(this.due.get(id) || this.rests(id))) return;
        this.due.set(id, false);
        await this.chats.exchange(id, () => this.change(id));
      });
    } catch (error) {
      if (tab.switchTo === wanted) this.forget(tab);
      throw error;
    } finally {
      const mayStop = this.due.get(id) === true;
      this.due.delete(id);
      const isNewer = tab.switchTo !== undefined && tab.switchTo !== wanted;
      if (isNewer && (mayStop || this.rests(id)))
        this.goOn(tab, mayStop).catch((error: Error) => this.tell(error.message));
    }
  }

  private async change(tabId: string): Promise<void> {
    const tab = this.store.state.tabs.find(({ id }) => id === tabId);
    // The user may have thought better of it while another change was under way.
    if (tab?.kind !== "chat" || !tab.switchTo?.accountId) return;
    const { accountId } = tab.switchTo;
    try {
      const { status } = await this.desk.switchTab(tabId, accountId);
      if (status !== "ok") throw new Error(t().accounts.notSwitched(tab.title, this.store.account(accountId).name));
    } finally {
      if (tab.switchTo?.accountId === accountId) this.forget(tab);
    }
  }

  private async switch(tabId: string, to: SessionWorker, { later, stop, merge }: SwitchHow): Promise<SwitchResult> {
    const tab = this.chat(tabId);
    const { provider, accountId } = to;
    if (provider !== tab.provider || !accountId) throw new Error(t().common.otherAgent);
    if (this.store.account(accountId).provider !== provider) throw new Error(t().common.otherAgent);
    const isBusy = () => !later && !stop && !this.rests(tabId);
    if (isBusy()) return { status: "busy" };
    // What has to be asked is asked now, while the user is here.
    const shared = await this.desk.shareWith(tab.projectId, accountId, merge);
    if (shared.status !== "ok") return shared;
    // This may have taken seconds, and the user has gone on with the agent.
    if (isBusy()) return { status: "busy" };
    this.store.update(() => (tab.switchTo = { provider, accountId }));
    if (stop || this.rests(tabId)) await this.goOn(tab, stop);
    // Codex, for one, would work through its whole queue before it rests.
    else this.chats.hold(tabId).catch((error: Error) => this.tell(error.message));
    return shared;
  }

  private rests(tabId: string): boolean {
    return RESTS.includes(this.chats.states()[tabId]);
  }

  private forget(tab: ChatTab): void {
    if (!tab.switchTo) return;
    this.store.update(() => delete tab.switchTo);
    this.chats.release(tab.id).catch((error: Error) => this.tell(error.message));
  }

  private chat(tabId: string): ChatTab {
    const tab = this.store.tab(tabId);
    if (tab.kind !== "chat") throw new Error(t().common.notChat);
    return tab;
  }
}
