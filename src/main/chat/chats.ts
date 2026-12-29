import { randomUUID } from "node:crypto";
import { isQueued, mergeItem, timed } from "@shared/chat";
import { isTaskTool } from "@shared/tasks";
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
import { TAB_VARIABLE, type TabProcesses } from "../env/host";
import type { AgentProcess } from "../env/run";
import { stopTab } from "../env/stop";
import type { Store } from "../store";
import type { AgentEvents, BrowserAccess, ChatAgent, ChatMessage, ChatOptions, ChatProvider } from "./agent";
import { isReplaced, namedModel } from "./choice";
import { accountNote, joinTexts, keepAnswer, keepTasks, nameTab, taken, takenNow, withTasks } from "./kept";
import type { Chat, ChatEvents } from "./opened";
import { type Loaded, lostNote, Past, withProblem } from "./past";
import { SavedAsks, type SavedConversation, type Tell } from "./saved";
import { tabStateOf } from "./tab-state";

/** Text grows by a few letters at a time; the window gets it in larger pieces. */
const BATCH_MS = 40;
/** Time for an agent to save the conversation and end by itself. */
const END_MS = 3000;

/** The chats that have been opened since the start of the app, each with an agent process of its own. */
export class Chats {
  private readonly chats = new Map<string, Promise<Chat>>();
  private readonly status = new Map<string, TabState>();
  /** The last step in the life of an agent; the next one waits for it, see `inTurn`. */
  private readonly steps = new Map<string, Promise<unknown>>();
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
    private readonly browserFor: (tabId: string) => BrowserAccess | undefined = () => undefined,
  ) {
    this.saved = new SavedAsks(jobs);
  }

  states(): Record<string, TabState> {
    return Object.fromEntries(this.status);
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
    return { info, items };
  }

  /** Puts older messages in front of those that are shown and returns them. */
  async earlier(tabId: string): Promise<{ items: ChatItem[]; hasEarlier: boolean }> {
    const chat = await this.chat(tabId);
    const items = await chat.past.show(chat);
    // Not told on its own: the window needs both at once to keep the place the user reads.
    chat.info = { ...chat.info, hasEarlier: chat.past.isLeft };
    return { items, hasEarlier: chat.past.isLeft };
  }

  async send(tabId: string, message: { text: string; images: ChatImage[] }): Promise<void> {
    if (this.isClosed(tabId)) return this.takeBack(tabId, message);
    const chat = await this.chat(tabId);
    if (this.isClosed(tabId)) return this.takeBack(tabId, message);
    const own = { ...message, id: randomUUID() };
    this.keep(tabId, chat, own);
    return this.inTurn(tabId, async () => {
      // The chat has moved to a terminal or the app ends; its end gives the text back as a draft.
      if (this.isClosed(tabId)) return;
      await this.wake(tabId, chat).catch((error) => {
        // The window puts a message that was refused back into the text field.
        this.drop(tabId, chat, own.id);
        throw error;
      });
      if (!this.isClosed(tabId)) this.pass(tabId, chat, own);
    });
  }

  /** The start of an agent takes a while, and the app may fail meanwhile: the message is shown and saved at once. */
  private keep(tabId: string, chat: Chat, { id, text, images }: ChatMessage): void {
    const tab = this.tab(tabId);
    chat.unsent.add(id);
    this.setItem(tabId, chat, { id, type: "user", text, ...(images.length > 0 ? { images } : {}), queued: true });
    this.store.update(() => (tab.waiting = [...(tab.waiting ?? []), { id, text }]));
    nameTab(this.store, tab, chat.provider.name, text);
  }

  private pass(tabId: string, chat: Chat, message: ChatMessage): void {
    const { id } = message;
    chat.unsent.delete(id);
    // Between two turns the agent rests for a moment, though it has not come to the messages in its queue.
    const others = this.tab(tabId).waiting?.some((other) => other.id !== id && !chat.unsent.has(other.id));
    const resting = chat.info.status === "idle";
    const item = chat.items.find((one) => one.id === id);
    if (resting && !others && item && isQueued(item)) this.setItem(tabId, chat, takenNow(item));
    if (resting) this.setInfo(tabId, chat, { status: "working" });
    chat.agent?.send(message);
  }

  private drop(tabId: string, chat: Chat, id: string): void {
    chat.unsent.delete(id);
    taken(this.store, this.tab(tabId), (other) => other === id);
    this.setItems(
      tabId,
      chat,
      chat.items.filter((item) => item.id !== id),
    );
  }

  private isClosed(tabId: string): boolean {
    return this.closing || this.closed.has(tabId);
  }

  /** Two steps at once would start two agents, or the end of one would take the other with it. */
  private inTurn<T>(tabId: string, step: () => Promise<T>): Promise<T> {
    const result = (this.steps.get(tabId) ?? Promise.resolve()).then(step);
    const done = result.catch(() => undefined);
    this.steps.set(tabId, done);
    void done.then(() => {
      if (this.steps.get(tabId) === done) this.steps.delete(tabId);
    });
    return result;
  }

  /** The tab may have been closed a moment ago. */
  saveDraft(tabId: string, text: string): void {
    const tab = this.store.state.tabs.find(({ id }) => id === tabId);
    if (tab?.kind !== "chat" || (tab.draft ?? "") === text) return;
    this.store.update(() => (tab.draft = text || undefined));
  }

  async interrupt(tabId: string): Promise<void> {
    const chat = await this.chat(tabId);
    await chat.agent?.interrupt();
  }

  async stopWork(tabId: string, workId: string): Promise<void> {
    const chat = await this.chat(tabId);
    await chat.agent?.stopWork(workId);
  }

  async answer(tabId: string, itemId: string, answer: PermissionAnswer): Promise<void> {
    const chat = await this.chat(tabId);
    const item = chat.agent?.answer(itemId, answer);
    if (!item) throw new Error(t().agents.notWaiting);
    this.setItem(tabId, chat, item);
  }

  async configure(tabId: string, options: ChatOptions): Promise<void> {
    const chat = await this.chat(tabId);
    const { permissionMode: mode } = options;
    const { modes } = chat.info;
    if (mode !== undefined && modes.length > 0 && !modes.includes(mode)) throw new Error(t().agents.noMode(mode));
    // Without an agent there is nothing to wait for: the one that is being started has to find the choice in the tab.
    const inForce = chat.agent ? await chat.agent.configure(options) : options;
    const tab = this.tab(tabId);
    this.store.update(() => Object.assign(tab, inForce));
    this.setInfo(tabId, chat, inForce);
  }

  async report(tabId: string): Promise<ChatReport | null> {
    const chat = await this.chat(tabId);
    return (await chat.agent?.report()) ?? null;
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
        if (!this.isClosed(tabId)) await this.wake(tabId, chat);
      });
    };
    const done = restart().finally(() => this.restarts.delete(tabId));
    this.restarts.set(tabId, done);
    return done;
  }

  /** Ends the agent with everything it has started. The chat cannot be opened again under this number. */
  close(tabId: string): Promise<void> {
    const underWay = this.closed.get(tabId);
    if (underWay) return underWay;
    const finish = async () => {
      const chat = await this.chats.get(tabId)?.catch(() => undefined);
      this.chats.delete(tabId);
      this.status.delete(tabId);
      if (chat) await this.inTurn(tabId, () => this.end(tabId, chat));
      this.status.delete(tabId);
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
    const { env, path } = this.store.project(tab.projectId);
    const { sessionId, model, effort, permissionMode = "" } = tab;
    const saved = sessionId ? withProblem(await provider.load(env, path, sessionId)) : null;
    const past = new Past();
    const items = saved ? past.begin({ ...saved, items: withTasks(saved.items, tab) }) : [];
    const { modes } = provider;
    const info: ChatInfo = {
      ...{ tabId: tab.id, status: "starting", sessionId, model: namedModel(model), models: [], effort },
      ...{ permissionMode, modes, commands: [], hasEarlier: past.isLeft },
    };
    const chat: Chat = {
      ...{ provider, items, past, info, saved: saved !== null },
      ...{ changed: new Set<string>(), unsent: new Set<string>() },
    };
    keepTasks(this.store, tab.id, chat.items);
    // From now on the conversation goes on without it.
    if (tab.last) this.store.update(() => (tab.last = undefined));
    // The agent had these, though the last run of the app has not learned of it.
    taken(this.store, tab, (id) => chat.items.some((item) => item.id === id));
    // The last run of the app has ended before the agent has taken them.
    this.giveBack(tab.id, chat);
    // The history can be read without the agent, so a failed start is shown in the chat itself.
    this.inTurn(tab.id, () => this.wake(tab.id, chat)).catch((error: Error) => this.fail(tab.id, chat, error.message));
    return chat;
  }

  private fail(tabId: string, chat: Chat, text: string): void {
    this.setItem(tabId, chat, { id: randomUUID(), type: "notice", level: "error", text });
    this.setInfo(tabId, chat, { status: "error" });
  }

  /** Starts the agent if it is not running. */
  private async wake(tabId: string, chat: Chat): Promise<void> {
    if (chat.agent) return;
    if (chat.info.status !== "starting") this.setInfo(tabId, chat, { status: "starting" });
    await this.start(tabId, chat).catch((error) => {
      this.setInfo(tabId, chat, { status: "error" });
      throw error;
    });
  }

  private showFound(tabId: string, chat: Chat, found: Loaded | null): void {
    chat.saved = found !== null;
    // An agent that gives the numbers itself has had this conversation.
    if (!found && chat.provider.givesNumber) this.setItem(tabId, chat, lostNote());
    // Before there was nothing to show but the messages for this agent.
    if (!found?.items.length || !chat.items.every(isQueued)) return;
    this.setItems(tabId, chat, [...chat.past.begin(found), ...chat.items]);
    this.setInfo(tabId, chat, { hasEarlier: chat.past.isLeft });
  }

  private async start(tabId: string, chat: Chat): Promise<void> {
    const tab = this.tab(tabId);
    const { env, path } = this.store.project(tab.projectId);
    const sessionId = tab.sessionId ?? randomUUID();
    if (!chat.saved && tab.sessionId)
      this.showFound(tabId, chat, withProblem(await chat.provider.load(env, path, sessionId)));
    await this.jobs.ready();
    if (chat.agent || !this.chats.has(tabId)) return;
    if (chat.saved || !chat.provider.givesNumber) this.setSession(tab, chat, sessionId);
    // Only now: the user may have changed them while the agent was being started.
    const { model, effort, permissionMode } = tab;
    let agent: ChatAgent | undefined;
    const account = this.accountOf(tab);
    const note = accountNote(chat.items, chat.account, account);
    if (note) this.setItem(tabId, chat, note);
    chat.account = account;
    chat.agent = agent = chat.provider.start(
      {
        ...{ env, path, sessionId, resume: chat.saved },
        profile: account?.dir ?? null,
        options: { model, effort, permissionMode },
        vars: { [TAB_VARIABLE]: tabId },
        started: (process) => this.watch(tabId, chat, process),
        browser: this.browserFor(tabId),
        tasks: this.store.state.settings.agentTasks,
      },
      this.agentEvents(tab, chat, account, () => chat.agent === agent),
    );
    // Without a choice the agent decides by its settings and tells it with the first answer.
    this.setInfo(tabId, chat, { status: "idle", permissionMode: permissionMode ?? "" });
  }

  private watch(tabId: string, chat: Chat, process: AgentProcess): void {
    if (process.pid) this.jobs.add(tabId, process.pid);
    chat.ended = new Promise((resolve) => {
      process.once("exit", () => resolve());
      process.once("error", () => resolve());
    });
  }

  private agentEvents(tab: ChatTab, chat: Chat, account: Account | undefined, current: () => boolean): AgentEvents {
    const { id: tabId } = tab;
    let told: Partial<ChatInfo> = {};
    return {
      item: (item, isOld) => chat.past.takes(item) || this.setItem(tabId, chat, item, isOld),
      info: ({ sessionId, ...patch }) => {
        // An agent that is being ended still says a few words; the state belongs to the next one.
        if (!current()) return;
        if (sessionId) this.setSession(tab, chat, sessionId);
        this.follow(tab, chat, patch, told);
        told = { ...told, ...patch };
        this.setInfo(tabId, chat, patch);
      },
      taken: (itemId) => {
        const item = chat.items.find(({ id }) => id === itemId);
        if (item && isQueued(item)) this.setItem(tabId, chat, takenNow(item));
        taken(this.store, tab, (id) => id === itemId);
      },
      reset: () => {
        // What waits in the queue belongs to the conversation that begins now.
        chat.past.clear();
        this.setItems(tabId, chat, chat.items.filter(isQueued));
        this.setInfo(tabId, chat, { hasEarlier: false });
      },
      // The tab may already work under another account.
      limits: (limits) => account && this.events.limits(account, limits),
      ended: (problem) => {
        if (!current()) return;
        chat.agent = undefined;
        this.giveBack(tabId, chat);
        if (problem) this.fail(tabId, chat, problem);
        else this.setInfo(tabId, chat, { status: "closed" });
      },
    };
  }

  /** Keeps in the tab what the agent tells about itself. `told` is what it has told before. */
  private follow(tab: ChatTab, chat: Chat, patch: Partial<ChatInfo>, told: Partial<ChatInfo>): void {
    const { permissionMode, status, contextPercent: context, model } = patch;
    if (isReplaced(tab.model, told.model, model)) this.store.update(() => (tab.model = model));
    // Without a choice the mode comes from the user's settings; a change of it belongs to this conversation.
    const before = tab.permissionMode ?? told.permissionMode;
    if (permissionMode && before && permissionMode !== before)
      this.store.update(() => (tab.permissionMode = permissionMode));
    if (context !== undefined && context !== tab.context) this.store.update(() => (tab.context = context));
    // The answer is complete, so the agent had the message that has started it.
    if (status === "idle") taken(this.store, tab, (id) => !chat.items.some((item) => item.id === id && isQueued(item)));
  }

  private async end(tabId: string, chat: Chat): Promise<void> {
    const { agent, ended } = chat;
    chat.agent = undefined;
    agent?.close();
    if (ended) await Promise.race([ended, new Promise((resolve) => setTimeout(resolve, END_MS))]);
    await stopTab(this.jobs, tabId);
    this.giveBack(tabId, chat);
    // It has not finished: the app has ended it.
    this.setInfo(tabId, chat, { status: "closed" }, true);
  }

  /** What the agent has not taken goes back to the text field, so nothing the user has written is lost. */
  private giveBack(tabId: string, chat: Chat): void {
    const tab = this.store.state.tabs.find(({ id }) => id === tabId);
    if (tab?.kind !== "chat") return;
    // The next agent gets what no agent has had yet, unless there will be none.
    const isKept = ({ id }: { id: string }) => chat.unsent.has(id) && !this.isClosed(tabId);
    const kept = tab.waiting?.filter(isKept) ?? [];
    const waiting = tab.waiting?.filter((message) => !isKept(message)) ?? [];
    if (waiting.length === 0) return;
    const text = waiting.flatMap((message) => message.text || []).join("\n\n");
    const isWaiting = ({ id }: ChatItem) => waiting.some((message) => message.id === id);
    const images = chat.items.flatMap((item) => (item.type === "user" && isWaiting(item) && item.images) || []);
    this.store.update(() => (tab.waiting = kept.length > 0 ? kept : undefined));
    if (chat.items.some(isWaiting)) {
      const rest = chat.items.filter((item) => !isWaiting(item));
      this.setItems(tabId, chat, rest);
      this.takeBack(tabId, { text, images });
    } else this.store.update(() => (tab.draft = joinTexts(text, tab.draft)));
  }

  /** The message goes back to the text field. Until the new state comes, the window knows only its own draft. */
  private takeBack(tabId: string, message: { text: string; images: ChatImage[] }): void {
    const tab = this.tab(tabId);
    this.events.returned(tabId, message);
    this.store.update(() => (tab.draft = joinTexts(message.text, tab.draft)));
  }

  private setItems(tabId: string, chat: Chat, items: ChatItem[]): void {
    chat.items = items;
    keepTasks(this.store, tabId, items);
    chat.changed.clear();
    this.events.reset(tabId, items, chat.past.isLeft);
  }

  private setSession(tab: ChatTab, chat: Chat, sessionId: string): void {
    if (chat.info.sessionId !== sessionId && chat.info.sessionId) chat.saved = false;
    chat.info.sessionId = sessionId;
    if (tab.sessionId === sessionId) return;
    this.store.update(() => {
      tab.sessionId = sessionId;
    });
  }

  private setItem(tabId: string, chat: Chat, item: ChatItem, isOld = false): void {
    chat.items = mergeItem(chat.items, timed(chat.items, item, isOld ? undefined : Date.now()));
    if (isTaskTool(item)) keepTasks(this.store, tabId, chat.items);
    chat.changed.add(item.id);
    chat.timer ??= setTimeout(() => this.flush(tabId, chat), BATCH_MS);
  }

  private flush(tabId: string, chat: Chat): void {
    clearTimeout(chat.timer);
    chat.timer = undefined;
    if (chat.changed.size === 0) return;
    // In the order they have here: the window puts a new item behind those it has got before.
    for (const item of chat.items) if (chat.changed.has(item.id)) this.events.item(tabId, item);
    chat.changed.clear();
  }

  private setInfo(tabId: string, chat: Chat, patch: Partial<ChatInfo>, isCutOff = false): void {
    // What an agent has started ends with it.
    Object.assign(chat.info, patch, chat.agent ? {} : { background: undefined });
    this.flush(tabId, chat);
    if (!this.chats.has(tabId)) return;
    this.events.info({ ...chat.info });
    const state = tabStateOf(chat.info);
    const before = this.status.get(tabId);
    if (before === state) return;
    this.status.set(tabId, state);
    const worked = before === "working" || before === "attention";
    // With messages in its queue the agent only takes a breath between two turns.
    const goesOn = isCutOff || (chat.info.status === "idle" && chat.items.some(isQueued));
    this.events.state(tabId, state, state === "attention" || (worked && !goesOn));
  }
}
