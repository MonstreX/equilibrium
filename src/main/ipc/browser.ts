import { randomUUID } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { shellEnv } from "@shared/accounts";
import { aboutAgent } from "@shared/agents";
import type { BrowserAgentsState } from "@shared/api";
import { pageUrl } from "@shared/sites";
import { t } from "@shared/texts";
import type { BrowserTab, EnvId, Tab, TabState } from "@shared/types";
import { BrowserAgents } from "../browser/agents";
import { Bridge, type BridgePaths } from "../browser/bridge";
import { Control } from "../browser/control";
import type { Order } from "../browser/orders";
import { Remote } from "../browser/remote";
import { SERVER_NAME } from "../browser/tools";
import { Typed } from "../browser/typed";
import type { ToolServer } from "../chat/agent";
import type { Store } from "../store";
import type { CoreHandlers } from "./dispatch";
import { addTab, freeTitle } from "./tabs";

const TITLE_LENGTH = 100;

export interface BrowserEvents {
  /** An action for the process with the window. */
  order(order: Order): void;
  /** The agent does not wait for this action any more. */
  cancel(orderId: string): void;
  /** Tells the user about a problem. */
  tell(message: string): void;
  /** The user has taken the page back from the agents. */
  release(tabId: string): void;
  agents(state: BrowserAgentsState): void;
  /** The agent waits for an answer of the user, or goes on. */
  waits(agentId: string, waits: boolean): void;
}

/** The browser as the core sees it: the tabs, the permissions and the agents. The pages are with the window. */
export class BrowserDesk {
  readonly remote: Remote;
  private readonly control: Control;
  private readonly agents: BrowserAgents;
  private readonly bridge: Bridge;
  /** The browser tab of every project that was used last. */
  private readonly lastUsed = new Map<string, string>();
  /** Tabs whose agents have been told about the browser. */
  private readonly prepared = new Map<string, EnvId>();
  /** What the user has typed in a terminal since the last Enter, and the terminals whose agent asks something. */
  private readonly typed = new Map<string, Typed>();
  private readonly asking = new Set<string>();
  /** Tools of others for the agents of chats, by the tab and the name of the server. */
  private readonly lent = new Map<string, Map<string, () => McpServer>>();
  /** The user knows that Codex in terminals has no browser here. */
  private told = false;

  constructor(
    private readonly store: Store,
    paths: BridgePaths,
    private readonly events: BrowserEvents,
  ) {
    this.remote = new Remote(
      (order) => events.order(order),
      (orderId) => events.cancel(orderId),
    );
    this.control = new Control(store, {
      changed: () => events.agents(this.state()),
      waits: (agentId, waits) => events.waits(agentId, waits),
    });
    this.agents = new BrowserAgents(store, this.remote, this.control, (projectId) => this.tabFor(projectId));
    this.bridge = new Bridge(paths, (agentId, name) => {
      return this.lent.get(agentId)?.get(name)?.() ?? this.agents.server(agentId);
    });
  }

  start(): Promise<void> {
    return this.bridge.start();
  }

  stop(): void {
    this.bridge.stop();
  }

  /** The tools for the agent of a chat, unless the user does not want them. */
  accessFor(agentId: string): ToolServer | undefined {
    if (!this.store.state.settings.agentBrowser) return undefined;
    const options = this.prepare(agentId, this.store.project(this.store.tab(agentId).projectId).env);
    const server = () => this.agents.server(agentId);
    return { name: SERVER_NAME, server, codexOptions: options ? [options.chat] : [], program: options?.program };
  }

  /** Other tools for the agent of a chat, which reach it in the same way. */
  lend(agentId: string, name: string, server: () => McpServer): ToolServer {
    const { chat, program } = this.bridge.lend(
      agentId,
      this.store.project(this.store.tab(agentId).projectId).env,
      name,
    );
    this.lent.set(agentId, (this.lent.get(agentId) ?? new Map()).set(name, server));
    return { name, server, codexOptions: [chat], program };
  }

  /** Tells the shells of a terminal about the browser; they pass it on to the agents that are started there. */
  prepareTerminal(tabId: string, shell: string): void {
    const options = this.prepare(tabId, shellEnv(shell));
    const tab = this.store.tab(tabId);
    const misses =
      tab.kind === "terminal" && tab.agent && aboutAgent(tab.agent.provider).browserByOption && options?.shell === null;
    if (!misses || this.told) return;
    this.told = true;
    this.events.tell(t().browser.notForCodex);
  }

  /** The user has given the agent something to do, so what they have taken from it before is over. */
  userWrote(tabId: string): void {
    this.control.userWrote(tabId);
  }

  /**
   * The user has typed in a terminal. Enter after a text sends a message, with Alt it only begins a new line there. Enter
   * alone may as well answer a question of the agent, which must not give it the browser back: not every agent shows that
   * it asks. So a message that is taken from the history of the agent does not count.
   */
  userTyped(tabId: string, data: string): void {
    // A text that was begun before the question is still there after it.
    if (this.asking.has(tabId)) return;
    const typed = this.typed.get(tabId) ?? new Typed();
    this.typed.set(tabId, typed);
    if (typed.add(data)) this.control.userWrote(tabId);
  }

  /** The user has changed the settings. */
  settingsChanged(): void {
    for (const [tabId, env] of this.prepared) this.prepare(tabId, env);
  }

  isWaiting(agentId: string): boolean {
    return this.control.isWaiting(agentId);
  }

  /** What was allowed for one answer ends with it. */
  tabState(tabId: string, state: TabState): void {
    if (state === "attention") this.asking.add(tabId);
    else this.asking.delete(tabId);
    if (state === "working" || state === "attention") this.control.works(tabId);
    else this.control.endTurn(tabId);
  }

  /** The user looks at the tab. */
  shown({ id, projectId, kind }: Tab): void {
    if (kind === "browser") this.lastUsed.set(projectId, id);
  }

  close(tabId: string): void {
    this.control.forget(tabId);
    this.bridge.forget(tabId);
    this.prepared.delete(tabId);
    this.lent.delete(tabId);
    this.typed.delete(tabId);
    this.asking.delete(tabId);
  }

  /** The page of the tab has gone to another address or has another name. The user's own name stays. */
  pageAt(tabId: string, url: string, title: string): void {
    const tab = this.store.state.tabs.find(({ id }) => id === tabId);
    if (tab?.kind !== "browser") return;
    const name = title.slice(0, TITLE_LENGTH);
    const renames = !tab.renamed && name !== "" && name !== tab.title;
    if (tab.url === url && !renames) return;
    this.store.update(() => {
      tab.url = url;
      if (renames) Object.assign(tab, { title: name, titled: true });
    });
  }

  /** A page opens another one; the user is taken there only from the page they look at. */
  pageOpens(from: string, url: string): void {
    const { projectId } = this.store.tab(from);
    const { activeProjectId, activeTabs } = this.store.state;
    const tab = this.open(projectId, pageUrl(url), activeProjectId === projectId && activeTabs[projectId] === from);
    // An agent goes on with the new page.
    this.shown(tab);
  }

  handlers() {
    const { control } = this;
    return {
      openBrowser: (projectId, url) => this.open(projectId, url ? pageUrl(url) : ""),
      browserAgents: () => this.state(),
      browserTake: (tabId) => {
        control.take(tabId);
        this.events.release(tabId);
      },
      answerSite: (requestId, answer) => control.answer(requestId, answer),
    } satisfies Partial<CoreHandlers>;
  }

  private state(): BrowserAgentsState {
    return { driven: this.control.driven(), requests: this.control.requests() };
  }

  private prepare(tabId: string, env: EnvId): ReturnType<Bridge["prepare"]> | null {
    this.prepared.set(tabId, env);
    if (this.store.state.settings.agentBrowser) return this.bridge.prepare(tabId, env);
    this.bridge.withdraw(tabId, env);
    return null;
  }

  /** The browser tab the user sees, otherwise the one that was used last; a new one does not take the user away. */
  private tabFor(projectId: string): string {
    const { tabs, activeTabs } = this.store.state;
    const own = tabs.filter((tab) => tab.projectId === projectId && tab.kind === "browser").map(({ id }) => id);
    const candidates = [activeTabs[projectId], this.lastUsed.get(projectId), own.at(-1)];
    const found = candidates.find((id) => id !== undefined && own.includes(id)) ?? this.open(projectId, "", false).id;
    this.lastUsed.set(projectId, found);
    return found;
  }

  private open(projectId: string, url: string, show = true): Tab {
    if (this.store.project(projectId).inactive) throw new Error(t().common.projectInactive);
    const siblings = this.store.state.tabs.filter((tab) => tab.projectId === projectId);
    const title = freeTitle(siblings, t().browser.name);
    const tab: BrowserTab = { id: randomUUID(), projectId, kind: "browser", title, url };
    if (show) {
      this.shown(tab);
      return addTab(this.store, tab);
    }
    this.store.update((state) => state.tabs.push(tab));
    return tab;
  }
}
