import { randomUUID } from "node:crypto";
import { isOpenIn } from "@shared/accounts";
import { aboutAgent, usualAgent } from "@shared/agents";
import type { Api } from "@shared/api";
import { usualShell } from "@shared/env";
import { barTabId } from "@shared/panes";
import { t } from "@shared/texts";
import type { ChatTab, Project, ProviderId, Tab, TerminalTab } from "@shared/types";
import { Asides } from "../chat/asides";
import type { Chats } from "../chat/chats";
import { closeTasks, freshOptions, keepShelf } from "../chat/kept";
import { chainOf, rememberChains } from "../chat/reading";
import type { Store } from "../store";
import type { Terminals } from "../terminal/terminals";
import type { AccountDesk } from "./accounts";
import type { AgentWatch } from "./agent-watch";
import type { Handlers } from "./dispatch";
import { HandOver } from "./hand-over";
import type { InactiveProjects } from "./inactive";
import { takePane } from "./panes";
import { addTab, freeTitle, replaceTab, setActiveTab } from "./tabs";
import { rememberChoice, rememberPast } from "./uses";

/** Another tab a conversation is open in: two agents must not write into one conversation. */
const tabWith = (store: Store, sessionId: string, except?: string): Tab | undefined =>
  store.state.tabs.find((tab) => tab.id !== except && isOpenIn(tab, sessionId));

/** Shows the tab in which a conversation is open already, if there is one. */
export async function showOpen(
  store: Store,
  inactive: Pick<InactiveProjects, "bringBack">,
  sessionId: string | undefined,
): Promise<Tab | undefined> {
  const open = sessionId ? tabWith(store, sessionId) : undefined;
  if (!open) return undefined;
  await inactive.bringBack(open.projectId);
  setActiveTab(store, open.projectId, open.id);
  return open;
}

/** Joins chats and terminals: a conversation moves between a chat and a terminal. */
export class ChatDesk {
  /** Moves between a chat and a terminal that have not ended yet. */
  private readonly moves = new Map<string, Promise<Tab>>();
  private readonly asides = new Asides((tabId) => this.chats.awake(tabId));
  private readonly handOver: HandOver;

  constructor(
    private readonly store: Store,
    private readonly chats: Chats,
    private readonly terminals: Terminals,
    private readonly agents: AgentWatch,
    private readonly accounts: Pick<AccountDesk, "ownAccount">,
    private readonly tell: (problem: string) => void,
    private readonly inactive: Pick<InactiveProjects, "bringBack">,
  ) {
    this.handOver = new HandOver(store, chats, {
      ownAccount: (project, provider, wanted) => this.ownAccount(project, provider, wanted),
      open: (projectId, options, draft) => this.openChat(projectId, options, draft),
      tell,
    });
  }

  handlers() {
    const { chats, store } = this;
    return {
      openChat: async (projectId, options) => {
        const tab = await this.openChat(projectId, options);
        if (!options.sessionId && !options.insteadOf) rememberChoice(store, tab);
        return tab;
      },
      chatOpen: (tabId) => chats.open(tabId),
      chatEarlier: (tabId) => chats.earlier(tabId),
      chatSend: (tabId, message) => chats.send(tabId, message),
      chatDraft: (tabId, text) => chats.saveDraft(tabId, text),
      chatShelf: (tabId, text) => keepShelf(store, tabId, text),
      chatCloseTasks: (tabId) => closeTasks(store, tabId),
      chatInterrupt: (tabId) => chats.interrupt(tabId),
      chatStopWork: (tabId, workId) => chats.stopWork(tabId, workId),
      chatSendNow: (tabId, itemId) => chats.sendNow(tabId, itemId),
      chatTakeBack: (tabId, itemId) => chats.takeBack(tabId, itemId),
      chatAnswer: (tabId, itemId, answer) => chats.answer(tabId, itemId, answer),
      chatConfigure: (tabId, options) => chats.configure(tabId, options),
      chatRestart: (tabId) => chats.restart(tabId),
      chatReport: (tabId) => chats.report(tabId),
      chatAside: (tabId, question) => this.asides.ask(tabId, question),
      chatAsideStop: (tabId) => this.asides.stop(tabId),
      chatToTerminal: (tabId) => this.move(tabId, () => this.toTerminal(tabId)),
      terminalToChat: (tabId) => this.move(tabId, () => this.toChat(tabId)),
      ...this.handOver.handlers(),
    } satisfies Partial<Handlers>;
  }

  lookedAt(...look: Parameters<HandOver["lookedAt"]>): ReturnType<HandOver["lookedAt"]> {
    return this.handOver.lookedAt(...look);
  }

  /** The account a tab of this agent gets for itself. */
  private ownAccount(project: Project, provider: ProviderId, wanted: string | undefined): string | undefined {
    const accountId = this.accounts.ownAccount(project, wanted);
    const own = this.store.state.accounts.find(({ id }) => id === accountId);
    if (own && own.provider !== provider) throw new Error(t().common.otherAgent);
    return accountId;
  }

  private async openChat(projectId: string, options: Parameters<Api["openChat"]>[1], draft?: string): Promise<Tab> {
    const { store } = this;
    const project = store.project(projectId);
    const { provider = usualAgent(project, store.state.settings), sessionId, title } = options;
    const accountId = this.ownAccount(project, provider, options.accountId);
    const open = await showOpen(store, this.inactive, sessionId);
    if (open) return open;
    const siblings = store.state.tabs.filter((tab) => tab.projectId === projectId);
    const old = siblings.find((tab) => tab.id === options.insteadOf && tab.kind === "chat");
    if (old && this.isBusy(old)) throw new Error(t().agents.stillAnswers);
    const { name } = this.chats.provider(provider);
    const { permissionMode, ...others } = freshOptions(store, provider);
    const tab: ChatTab = {
      id: randomUUID(),
      projectId,
      kind: "chat",
      ...(title ? { title, titled: true } : { title: freeTitle(siblings, t().agents.chatWith(name)) }),
      provider,
      sessionId,
      accountId,
      ...(old?.kind === "chat" ? { draft: old.draft, shelf: old.shelf } : { draft }),
      permissionMode,
      // A saved conversation has a model of its own.
      ...(sessionId ? {} : others),
      ...chainOf(store, sessionId),
    };
    if (!old) return addTab(store, tab);
    rememberPast(store, [old]);
    replaceTab(store, old.id, tab);
    setActiveTab(store, projectId, tab.id);
    // The new chat is there in any case, and the window has to learn about it.
    await this.chats.close(old.id).catch((error: Error) => {
      this.tell(t().agents.oldNotEnded(error.message));
    });
    return tab;
  }

  /** The end of its agent would cut an answer off, or a message that the agent has not taken yet. */
  private isBusy(chat: Tab): boolean {
    const state = this.chats.states()[chat.id];
    return ["working", "attention", "background"].includes(state) || (chat.kind === "chat" && !!chat.waiting?.length);
  }

  /** A second request joins the first one. */
  private move(tabId: string, start: () => Promise<Tab>): Promise<Tab> {
    const move = this.moves.get(tabId) ?? start().finally(() => this.moves.delete(tabId));
    this.moves.set(tabId, move);
    return move;
  }

  /** The process of the chat ends first, only then the same conversation opens in the terminal. */
  private async toTerminal(tabId: string): Promise<Tab> {
    const { store } = this;
    const chat = store.tab(tabId);
    if (chat.kind !== "chat") throw new Error(t().common.notChat);
    // It would not know what the user has said here.
    if (chat.due) throw new Error(t().agents.historyDue(aboutAgent(chat.provider).name));
    await this.chats.close(tabId);
    rememberChains(store, [chat]);
    const { projectId, title, renamed, titled, provider, model, effort, permissionMode, context } = chat;
    const project = store.project(projectId);
    // The user has chosen another account already, and here is the end of the answer it has waited for.
    const isChosen = chat.switchTo?.provider === provider;
    const accountId = isChosen ? this.ownAccount(project, provider, chat.switchTo?.accountId) : chat.accountId;
    const tab: TerminalTab = {
      id: randomUUID(),
      projectId,
      kind: "terminal",
      title,
      shell: usualShell(project.env),
      agent: {
        ...{ provider, sessionId: chat.sessionId ?? (aboutAgent(provider).takesNumber ? randomUUID() : undefined) },
        draft: chat.draft,
        shelf: chat.shelf,
        options: { model, effort, permissionMode },
      },
      ...{ renamed, titled, accountId, context },
    };
    this.terminals.runFirstCommand(tab.id);
    return replaceTab(store, tabId, tab);
  }

  private async toChat(tabId: string): Promise<Tab> {
    const { store } = this;
    const terminal = store.tab(tabId);
    if (terminal.kind !== "terminal" || !terminal.agent) throw new Error(t().agents.noConversation);
    // The conversation may have been changed inside the agent a moment ago.
    await this.agents.look(tabId).catch((error: Error) => {
      console.error(error.message);
      throw new Error(t().agents.conversationUnknown);
    });
    const runs = this.agents.running(tabId)?.provider;
    if (runs && runs !== terminal.agent.provider) {
      const [here, own] = [aboutAgent(runs).name, aboutAgent(terminal.agent.provider).name];
      throw new Error(t().agents.otherRuns(own, here));
    }
    if (terminal.running) {
      throw new Error(t().agents.otherFolder(terminal.running.cwd));
    }
    const { projectId, title, renamed, titled, agent, accountId, context } = terminal;
    const { provider, sessionId, draft, shelf, options } = agent;
    const other = sessionId ? tabWith(store, sessionId, tabId) : undefined;
    if (other) throw new Error(t().agents.openElsewhere(other.title));
    await this.terminals.close(tabId);
    const chat: ChatTab = {
      ...{ id: randomUUID(), projectId, kind: "chat", title, provider, sessionId, draft, shelf },
      ...{ ...options, renamed, titled, accountId, context, ...chainOf(store, sessionId) },
    };
    const shown = store.state.activeTabs[projectId] === barTabId(store.tab(tabId));
    // The other panes stay where they are, and the chat gets a tab of its own.
    takePane(store, tabId);
    replaceTab(store, tabId, chat);
    // Not `setActiveTab`: the user may have gone to another project meanwhile.
    if (shown) {
      store.update((state) => {
        state.activeTabs[projectId] = chat.id;
      });
    }
    return chat;
  }
}
