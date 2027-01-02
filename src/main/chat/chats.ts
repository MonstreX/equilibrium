import { randomUUID } from "node:crypto";
import { canJoin, isQueued } from "@shared/chat";
import type { SessionWorker } from "@shared/session-choice";
import { t } from "@shared/texts";
import type {
  Account,
  ChatImage,
  ChatInfo,
  ChatItem,
  ChatReport,
  ChatTab,
  PermissionAnswer,
  ProviderId,
  SideAnswer,
  TabState,
} from "@shared/types";
import { isNotInstalled } from "../env/find";
import { TAB_VARIABLE, type TabProcesses } from "../env/host";
import { stopTab } from "../env/stop";
import type { Store } from "../store";
import type { AgentEvents, ChatAgent, ChatMessage, ChatOptions, ChatProvider, ToolServer } from "./agent";
import { answered, carrying, delivered, recall, rested } from "./carried";
import { ALONE, beginWith, goOnWith, presentPart, renumber, withDivider } from "./chain";
import { unwrapped } from "./earlier";
import { heldIn, hold, letGo, queueOf } from "./held";
import { inTurns } from "./in-turn";
import {
  accountNote,
  failNote,
  follow,
  freshOptions,
  isSaid,
  keepAnswer,
  keepChoices,
  keepTasks,
  saveDraft,
  taken,
  takenNow,
  withoutNeeds,
  withTasks,
} from "./kept";
import { type Chat, type ChatEvents, endOf, firstInfo, forWindow } from "./opened";
import { Past } from "./past";
import { findPresent, readChat, rememberChains } from "./reading";
import { SavedAsks, type SavedConversation, type Tell } from "./saved";
import { Shown } from "./shown";
import { Unsent } from "./unsent";

/** Time for an agent to save the conversation and end by itself. */
const END_MS = 3000;

/** The chats that have been opened since the start of the app, each with an agent process of its own. */
export class Chats {
  private readonly chats = new Map<string, Promise<Chat>>();
  private readonly shown: Shown;
  private readonly unsent: Unsent;
  /** For the steps in the life of an agent. */
  private readonly inTurn = inTurns();
  private readonly restarts = new Map<string, Promise<void>>();
  /** Chats that have been closed. Their tabs are gone or are about to go. */
  private readonly closed = new Map<string, Promise<void>>();
  /** The app is about to end, so nothing may start any more. */
  private closing = false;
  private readonly saved: SavedAsks;

  constructor(
    private readonly store: Store,
    private readonly jobs: Pick<TabProcesses, "ready" | "add" | "stop">,
    private readonly providers: (id: ProviderId) => ChatProvider,
    /** The account a chat works under. */
    private readonly accountOf: (tab: ChatTab) => Account | undefined,
    private readonly events: ChatEvents,
    private readonly serversFor: (tabId: string) => ToolServer[] = () => [],
  ) {
    this.saved = new SavedAsks(jobs);
    this.shown = new Shown(store, events, (tabId) => this.chats.has(tabId));
    this.unsent = new Unsent(store, this.shown, events);
  }

  states(): Record<string, TabState> {
    return this.shown.states();
  }

  provider(id: ProviderId): ChatProvider {
    return this.providers(id);
  }

  askSaved(
    id: ProviderId,
    saved: SavedConversation,
    question: string,
    signal: AbortSignal,
    tell: Tell,
  ): Promise<SideAnswer> {
    return this.saved.ask(this.provider(id), saved, question, signal, tell);
  }

  /** The conversation as it is now; its agent starts in the background. */
  async open(tabId: string): Promise<{ info: ChatInfo; items: ChatItem[] }> {
    const { info, items } = await this.chat(tabId);
    return { info, items: items.map(forWindow) };
  }

  /** Puts older messages in front of those that are shown and returns them. */
  async earlier(tabId: string): Promise<{ items: ChatItem[]; hasEarlier: boolean }> {
    const chat = await this.chat(tabId);
    const items = await chat.past.show(chat);
    // Not told on its own: the window needs both at once to keep the place the user reads.
    chat.info = { ...chat.info, hasEarlier: chat.past.isLeft };
    return { items: items.map(forWindow), hasEarlier: chat.past.isLeft };
  }

  /** As the core has it, with its pictures. */
  async itemsOf(tabId: string): Promise<ChatItem[]> {
    return (await this.chat(tabId)).items;
  }

  async send(tabId: string, message: { text: string; images: ChatImage[] }): Promise<void> {
    if (this.isClosed(tabId)) return this.unsent.takeBack(this.tab(tabId), message);
    const chat = await this.chat(tabId);
    if (this.isClosed(tabId)) return this.unsent.takeBack(this.tab(tabId), message);
    const own = { ...message, id: randomUUID() };
    this.unsent.keep(this.tab(tabId), chat, own);
    return this.inTurn(tabId, async () => {
      // The chat has moved to a terminal or the app ends; its end gives the text back as a draft. Or the user has taken it.
      const isGone = () => this.isClosed(tabId) || !chat.unsent.has(own.id);
      if (isGone()) return;
      if (this.tab(tabId).switchTo || chat.holding) return hold(chat, [own.id]);
      await this.wake(tabId, chat).catch((error) => {
        // The window puts a message that was refused back into the text field.
        if (this.unsent.drop(this.tab(tabId), chat, own.id)) throw error;
      });
      if (!isGone()) this.pass(tabId, chat, own);
    });
  }

  /** A message that waits for the end of the answer goes into it. What the agent has begun with stays as it is. */
  async sendNow(tabId: string, itemId: string): Promise<void> {
    const chat = await this.chat(tabId);
    await this.inTurn(tabId, async () => {
      const own = await this.unsent.fetch(this.tab(tabId), chat, itemId);
      if (!own || this.isClosed(tabId)) return;
      if (this.tab(tabId).switchTo || chat.holding) return hold(chat, [own.id]);
      this.pass(tabId, chat, own, true);
    });
  }

  /** The user changes a message that waits: it goes back to the text field, unless the agent has begun with it. */
  async takeBack(tabId: string, itemId: string): Promise<void> {
    const chat = await this.chat(tabId);
    const change = () => this.unsent.change(this.tab(tabId), chat, itemId);
    await (chat.unsent.has(itemId) ? change() : this.inTurn(tabId, change));
  }

  private pass(tabId: string, chat: Chat, message: ChatMessage, isNow = false): void {
    const { id } = message;
    const wantsIn = isNow || this.store.state.settings.duringWork === "answer";
    const joins = wantsIn && canJoin(this.tab(tabId).provider, message.text);
    this.unsent.passed(this.tab(tabId), chat, id, joins);
    if (chat.info.status === "idle") this.shown.setInfo(tabId, chat, { status: "working" });
    const own = carrying(this.store, this.tab(tabId), chat, message);
    const { handed, mark } = chat.carrier?.id === id ? chat.carrier : {};
    const shown = chat.items.find((one) => one.id === id);
    // It may have waited for another agent before, which was to get the history with it.
    if (shown?.type === "user" && shown.handed !== handed) this.shown.setItem(tabId, chat, { ...shown, handed, mark });
    chat.agent?.send(own, joins);
  }

  private isClosed(tabId: string): boolean {
    return this.closing || this.closed.has(tabId);
  }

  /** The tab may have been closed a moment ago. */
  saveDraft(tabId: string, text: string): void {
    saveDraft(this.store, tabId, text);
  }

  async interrupt(tabId: string): Promise<void> {
    await (await this.chat(tabId)).agent?.interrupt();
  }

  async stopWork(tabId: string, workId: string): Promise<void> {
    await (await this.chat(tabId)).agent?.stopWork(workId);
  }

  async answer(tabId: string, itemId: string, answer: PermissionAnswer): Promise<void> {
    const chat = await this.chat(tabId);
    const item = chat.agent?.answer(itemId, answer);
    if (!item) throw new Error(t().agents.notWaiting);
    this.shown.setItem(tabId, chat, item);
  }

  async configure(tabId: string, options: ChatOptions): Promise<void> {
    const chat = await this.chat(tabId);
    const [mode, { modes }] = [options.permissionMode, chat.info];
    if (mode !== undefined && modes.length > 0 && !modes.includes(mode)) throw new Error(t().agents.noMode(mode));
    // Without an agent there is nothing to wait for: the one that is being started has to find the choice in the tab.
    const inForce = chat.agent ? await chat.agent.configure(options) : options;
    const tab = this.tab(tabId);
    this.store.update(() => Object.assign(tab, inForce));
    this.shown.setInfo(tabId, chat, inForce);
  }

  async report(tabId: string): Promise<ChatReport | null> {
    return (await (await this.chat(tabId)).agent?.report()) ?? null;
  }

  /** The agent of the chat; one that has ended is started again. */
  async awake(tabId: string): Promise<ChatAgent> {
    const chat = await this.chat(tabId);
    await this.inTurn(tabId, () => this.wake(tabId, chat));
    if (!chat.agent) throw new Error(t().agents.chatClosed);
    return chat.agent;
  }

  /** Starts the agent again, for example under another account; the conversation goes on. */
  restart(tabId: string): Promise<void> {
    const underWay = this.restarts.get(tabId);
    if (underWay) return underWay;
    const restart = async () => {
      const chat = await this.chat(tabId);
      await this.inTurn(tabId, async () => {
        await this.end(tabId, chat);
        await this.goOn(tabId, chat);
      });
    };
    const done = restart().finally(() => this.restarts.delete(tabId));
    this.restarts.set(tabId, done);
    return done;
  }

  /** Until another one goes on, the agent begins with nothing new. What it has not begun with waits here. */
  async hold(tabId: string): Promise<void> {
    const chat = await this.chat(tabId);
    const [agent, ids] = [chat.agent, queueOf(chat)];
    if (!agent?.takeBack || ids.length === 0) return;
    chat.holding = true;
    const back = await agent.takeBack(ids).finally(() => (chat.holding = false));
    // Whoever has ended it meanwhile has seen to its queue.
    if (chat.agent === agent) {
      hold(chat, back);
      this.unsent.waits(tabId, chat, back);
    }
    await this.release(tabId);
  }

  /** The agent goes on itself after all, also with what has waited for another one. */
  async release(tabId: string): Promise<void> {
    const chat = await this.chats.get(tabId)?.catch(() => undefined);
    const isFree = () => !this.isClosed(tabId) && !this.tab(tabId).switchTo;
    if (chat?.held.size && !chat.holding) await this.inTurn(tabId, async () => isFree() && this.goOn(tabId, chat));
  }

  /** Lets another one go on after `change`. What waits in the queue of the agent is given to that one. */
  async exchange(tabId: string, change: () => Promise<void>): Promise<void> {
    const chat = await this.chat(tabId);
    await this.inTurn(tabId, async () => {
      if (this.isClosed(tabId)) return;
      hold(chat, queueOf(chat));
      await this.end(tabId, chat);
      try {
        await change();
      } finally {
        await this.goOn(tabId, chat);
      }
    });
  }

  /** The agent works, and gets what has been held. */
  private async goOn(tabId: string, chat: Chat): Promise<void> {
    if (this.isClosed(tabId)) return;
    try {
      await this.wake(tabId, chat);
    } catch (error) {
      letGo(chat, [...chat.held]);
      this.unsent.giveBack(tabId, chat, this.isClosed(tabId));
      throw error;
    }
    // Somebody else has been chosen meanwhile.
    if (this.tab(tabId).switchTo) return;
    for (const { id, text, images = [] } of heldIn(chat)) this.pass(tabId, chat, { id, text, images });
  }

  /** Ends the agent with everything it has started. The chat cannot be opened again under this number. */
  close(tabId: string): Promise<void> {
    const underWay = this.closed.get(tabId);
    if (underWay) return underWay;
    const finish = async () => {
      const chat = await this.chats.get(tabId)?.catch(() => undefined);
      this.chats.delete(tabId);
      this.shown.forget(tabId);
      if (chat) await this.inTurn(tabId, () => this.end(tabId, chat));
      this.shown.forget(tabId);
    };
    const done = finish();
    this.closed.set(tabId, done);
    return done;
  }

  /** Ends the agent as well, but the chat can be opened again: only its project is put aside. */
  async rest(tabId: string): Promise<void> {
    const chat = await this.chats.get(tabId)?.catch(() => undefined);
    if (chat) keepAnswer(this.store, tabId, chat.items);
    // Also after a failure: the project may come back.
    await this.close(tabId).finally(() => this.closed.delete(tabId));
  }

  async closeAll(): Promise<void> {
    this.closing = true;
    await Promise.all([this.saved.closeAll(), ...[...this.chats.keys()].map((tabId) => this.close(tabId))]);
  }

  private tab(tabId: string): ChatTab {
    const tab = this.store.tab(tabId);
    if (tab.kind !== "chat") throw new Error(t().common.notChat);
    return tab;
  }

  private chat(tabId: string): Promise<Chat> {
    let chat = this.chats.get(tabId);
    if (!chat) {
      if (this.closing) return Promise.reject(new Error(t().common.appCloses));
      if (this.closed.has(tabId)) return Promise.reject(new Error(t().agents.chatClosed));
      const tab = this.tab(tabId);
      if (this.store.project(tab.projectId).inactive) return Promise.reject(new Error(t().common.projectInactive));
      chat = this.create(tab);
      this.chats.set(tabId, chat);
      chat.catch(() => this.chats.delete(tabId));
    }
    return chat;
  }

  private async create(tab: ChatTab): Promise<Chat> {
    const provider = this.provider(tab.provider);
    const { loaded, isSaved } = await readChat(this.store, tab, this.providers);
    const past = new Past();
    const items = loaded ? past.begin({ ...loaded, items: withTasks(withoutNeeds(loaded.items), tab) }) : [];
    const chat: Chat = {
      ...{ provider, items, past, info: firstInfo(tab, provider, past.isLeft), saved: isSaved },
      ...{ changed: new Set<string>(), unsent: new Set<string>(), held: new Set<string>() },
    };
    keepTasks(this.store, tab.id, chat.items);
    // From now on the conversation goes on without it.
    if (tab.last) this.store.update(() => (tab.last = undefined));
    // The agent had these, though the last run of the app has not learned of it.
    taken(this.store, tab, (id) => chat.items.some((item) => item.id === id));
    recall(this.store, tab, chat.items);
    // The last run of the app has ended before the agent has taken them.
    this.unsent.giveBack(tab.id, chat, this.isClosed(tab.id));
    // The history can be read without the agent, so a failed start is shown in the chat itself.
    this.inTurn(tab.id, () => this.wake(tab.id, chat)).catch((error: Error) => this.fail(tab.id, chat, error));
    return chat;
  }

  /** Another agent takes the chat over, or the one before comes back. Only within `exchange`: none runs now. */
  async handTo(tabId: string, to: SessionWorker, name?: string): Promise<void> {
    const chat = await this.chat(tabId);
    const tab = this.tab(tabId);
    const provider = this.provider(to.provider);
    const fresh = freshOptions(this.store, to.provider);
    // One that cannot be shown is a conversation all the same.
    const isEmpty = !tab.before && !chat.saved && !chat.items.some(isSaid);
    this.store.update(() => {
      if (isEmpty) beginWith(tab, { ...to, ...fresh }, chat.provider.name, provider.name);
      else goOnWith(tab, to, fresh);
    });
    // Its own conversation is looked for when it starts: it may be gone by now.
    Object.assign(chat, { provider, saved: false, account: undefined, carrier: undefined });
    this.shown.setItems(tabId, chat, withDivider(tab, chat.items, name));
    chat.info = firstInfo(tab, provider, chat.past.isLeft);
    this.shown.setInfo(tabId, chat, {});
  }

  private fail(tabId: string, chat: Chat, error: Error): void {
    const note = failNote(chat.items, error);
    if (note) this.shown.setItem(tabId, chat, note);
    this.shown.setInfo(tabId, chat, { status: "error" });
  }

  /** Starts the agent if it is not running. */
  private async wake(tabId: string, chat: Chat): Promise<void> {
    if (chat.agent) return;
    if (chat.info.status !== "starting") this.shown.setInfo(tabId, chat, { status: "starting" });
    await this.start(tabId, chat).catch((error) => {
      if (isNotInstalled(error)) this.fail(tabId, chat, error);
      else this.shown.setInfo(tabId, chat, { status: "error" });
      throw error;
    });
  }

  private async start(tabId: string, chat: Chat): Promise<void> {
    const tab = this.tab(tabId);
    const { env, path } = this.store.project(tab.projectId);
    if (!chat.saved && tab.sessionId) {
      const { store, shown, providers } = this;
      await findPresent({ store, shown, providers }, tab, chat, this.accountOf(tab));
    }
    const sessionId = tab.sessionId ?? randomUUID();
    await this.jobs.ready();
    if (chat.agent || !this.chats.has(tabId)) return;
    if (chat.saved || !chat.provider.givesNumber) this.setSession(tab, chat, sessionId);
    // Only now: the user may have changed them while the agent was being started.
    const { model, effort, permissionMode } = tab;
    let agent: ChatAgent | undefined;
    const account = this.accountOf(tab);
    const note = accountNote(chat.items, chat.account, account);
    if (note) this.shown.setItem(tabId, chat, note);
    Object.assign(chat, { account, carrier: undefined });
    chat.agent = agent = chat.provider.start(
      {
        ...{ env, path, sessionId, resume: chat.saved },
        profile: account?.dir ?? null,
        options: { model, effort, permissionMode },
        vars: { [TAB_VARIABLE]: tabId },
        started: (process) => {
          if (process.pid) this.jobs.add(tabId, process.pid);
          chat.ended = endOf(process);
        },
        servers: this.serversFor(tabId),
        tasks: this.store.state.settings.agentTasks,
      },
      this.agentEvents(tab, chat, account, () => chat.agent === agent),
    );
    for (const item of chat.items)
      if (item.type === "notice" && item.needs) this.shown.setItem(tabId, chat, { ...item, needs: undefined });
    // Without a choice the agent decides by its settings and tells it with the first answer.
    this.shown.setInfo(tabId, chat, { status: "idle", permissionMode: permissionMode ?? "" });
  }

  private agentEvents(tab: ChatTab, chat: Chat, account: Account | undefined, current: () => boolean): AgentEvents {
    const { id: tabId } = tab;
    let told: Partial<ChatInfo> = {};
    const isPresent = presentPart(tab);
    return {
      item: (one, isOld) => {
        const item = unwrapped(isOld ? withoutNeeds([one])[0] : one);
        // It tells its older parts again, whose place is somewhere above.
        const isElsewhere = isOld && !isPresent(item);
        if (chat.past.takes(item)) return;
        if (isElsewhere && !chat.items.some(({ id }) => id === item.id)) return;
        this.shown.setItem(tabId, chat, item, isOld);
        if (!isOld && current()) answered(this.store, tab, chat, item);
      },
      info: ({ sessionId, ...patch }) => {
        // An agent that is being ended still says a few words; the state belongs to the next one.
        if (!current()) return;
        if (sessionId) this.setSession(tab, chat, sessionId);
        follow(this.store, tab, chat, patch, told);
        if (patch.status === "idle") rested(chat);
        told = { ...told, ...patch };
        this.shown.setInfo(tabId, chat, patch);
        if (patch.models || patch.efforts || patch.modeNames) keepChoices(this.store, tab.provider, chat.info);
      },
      taken: (itemId) => {
        // It is meant for the next agent, see `exchange`.
        if (chat.unsent.has(itemId)) return;
        const item = chat.items.find(({ id }) => id === itemId);
        if (item && isQueued(item)) this.shown.setItem(tabId, chat, takenNow(item));
        taken(this.store, tab, (id) => id === itemId);
        delivered(this.store, tab, chat, itemId);
      },
      waits: (itemId) => this.unsent.waits(tabId, chat, [itemId]),
      reset: () => {
        // What waits in the queue belongs to the conversation that begins now.
        chat.past.clear();
        rememberChains(this.store, [tab]);
        this.store.update(() => Object.assign(tab, ALONE));
        this.shown.setItems(tabId, chat, chat.items.filter(isQueued));
        this.shown.setInfo(tabId, chat, { hasEarlier: false });
      },
      // The tab may already work under another account.
      limits: (limits) => account && this.events.limits(account, limits),
      ended: (problem) => {
        if (!current()) return;
        chat.agent = undefined;
        this.unsent.giveBack(tabId, chat, this.isClosed(tabId));
        if (problem) this.fail(tabId, chat, problem instanceof Error ? problem : new Error(problem));
        else this.shown.setInfo(tabId, chat, { status: "closed" });
      },
    };
  }

  private async end(tabId: string, chat: Chat): Promise<void> {
    const { agent, ended } = chat;
    chat.agent = undefined;
    agent?.close();
    if (ended) await Promise.race([ended, new Promise((resolve) => setTimeout(resolve, END_MS))]);
    await stopTab(this.jobs, tabId);
    this.unsent.giveBack(tabId, chat, this.isClosed(tabId));
    // It has not finished: the app has ended it.
    this.shown.setInfo(tabId, chat, { status: "closed" }, true);
  }

  private setSession(tab: ChatTab, chat: Chat, sessionId: string): void {
    if (chat.info.sessionId !== sessionId && chat.info.sessionId) chat.saved = false;
    chat.info.sessionId = sessionId;
    if (tab.sessionId === sessionId) return;
    this.store.update(() => renumber(tab, sessionId));
  }
}
