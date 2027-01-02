import { join } from "node:path";
import { accountFor, shellEnv } from "@shared/accounts";
import { t } from "@shared/texts";
import type { ChatTab, TabState } from "@shared/types";
import { LimitReader } from "./accounts/limits";
import { TabFolders } from "./accounts/status";
import { accountsOf, agentWith, moduleOf, statusTellers } from "./agents";
import { Chats } from "./chat/chats";
import { Copies } from "./chat/copies";
import { Listed } from "./chat/listed";
import type { ChatEvents } from "./chat/opened";
import { ShownPages } from "./chat/shown-pages";
import { Texts } from "./chat/texts";
import { createControl } from "./control";
import { host, type TabProcesses } from "./env/host";
import { processesOfTab } from "./env/tab-processes";
import { Drafts } from "./files/drafts";
import { GitWatcher } from "./git/watch";
import { GitWriter } from "./git/write";
import { AccountDesk } from "./ipc/accounts";
import { firstCommand } from "./ipc/agent-commands";
import { AgentWatch } from "./ipc/agent-watch";
import { BrowserDesk } from "./ipc/browser";
import { ChatSwitch } from "./ipc/chat-switch";
import { restCommands } from "./ipc/commands";
import { Describing } from "./ipc/describing";
import { dispatch } from "./ipc/dispatch";
import { EditDesk } from "./ipc/edits";
import { FileDesk } from "./ipc/files";
import { GitDesk } from "./ipc/git";
import { createHandlers } from "./ipc/handlers";
import { withoutResting } from "./ipc/inactive";
import { PictureDesk } from "./ipc/pictures";
import { ShownPageDesk } from "./ipc/shown-pages";
import { Idle } from "./link/idle";
import { buildOf } from "./link/place";
import { Server } from "./link/server";
import { Store } from "./store";
import { homeFor } from "./terminal/home";
import { startPlace } from "./terminal/shells";
import { Terminals } from "./terminal/terminals";

/** How old the knowledge about an agent may be in a shell that does not tell its end. */
const VERIFY_AGENTS_MS = 60_000;

type Send = Server["emit"];

/** `stateOf`: what the agent in the tab does when it does not wait for a permission. */
function openBrowser(
  store: Store,
  run: string,
  scripts: string,
  send: Send,
  stateOf: (tabId: string) => TabState | undefined,
): BrowserDesk {
  const paths = { program: process.execPath, script: join(scripts, "..", "browser", "bridge.cjs"), run };
  return new BrowserDesk(store, paths, {
    order: (order) => send("browserOrder", order),
    cancel: (id) => send("browserCancel", { id }),
    tell: (message) => send("problem", { message }),
    release: (tabId) => send("browserRelease", { tabId }),
    agents: (state) => send("browserAgents", state),
    waits: (tabId, waits) => {
      const state = waits ? "attention" : stateOf(tabId);
      if (state) send("tabState", { tabId, state, acted: waits });
    },
  });
}

/** One writer for both, so what an agent describes is what the user has ticked last. */
function openGit(store: Store, watcher: GitWatcher, jobs: TabProcesses, chats: Chats) {
  const writer = new GitWriter(jobs);
  return {
    git: new GitDesk(store, watcher, writer),
    describing: new Describing(store, writer, (tabId) => chats.awake(tabId)),
  };
}

/** Everything that has to survive a failure of the app: the state, the terminals, the agents. See ADR-0003. */
function createParts(dataDir: string, scripts: string, emit: Send) {
  const store = new Store(
    dataDir,
    (state) => emit("state", state),
    (message) => emit("problem", { message }),
  );
  const send = withoutResting(store, emit);
  restCommands(store);
  const jobs = host.tabProcesses(scripts);
  const tell = (message: string) => send("problem", { message });
  const runDir = join(dataDir, "run");
  const tabState = (tabId: string, state: TabState, acted: boolean) => {
    browser.tabState(tabId, state);
    // The agent works, but it can go on only after the answer of the user.
    send("tabState", { tabId, state: browser.isWaiting(tabId) ? "attention" : state, acted });
    accounts.tabState(tabId, state);
    switches.tabState(tabId, state);
  };
  const terminals = new Terminals(store, { scripts, run: runDir }, jobs, {
    data: (tabId, data, start) => send("termData", { tabId, data, start }),
    reset: (tabId) => send("termReset", { tabId }),
    exit: (tabId, code) => send("termExit", { tabId, code }),
    state: tabState,
    moved: (tabId) => folders.follow(tabId),
    conversation: (tabId, shown) => agents.shown(tabId, shown),
    agent: (tabId, runs) => {
      agents.changed(tabId, runs);
      if (!runs) folders.follow(tabId);
    },
    interrupted: (tabId) => agents.interrupted(tabId),
    firstCommand: async (tab, asked) => {
      const command = await firstCommand(store, tab, tell, asked);
      const { env, path } = await startPlace(tab, await homeFor(store, tab));
      await folders.prepare(tab, env === shellEnv(tab.shell) ? path : undefined);
      browser.prepareTerminal(tab.id, tab.shell);
      return command;
    },
  });
  const { part: findShown } = agentWith("findShown");
  const agents = new AgentWatch(store, (env, tabId, pids) => processesOfTab(jobs, env, tabId, pids), findShown);
  setInterval(() => void agents.verify(), VERIFY_AGENTS_MS);
  const limits = new LimitReader(store, (account) => accountsOf(account.provider).limits(account));
  const folders = new TabFolders(store, runDir, limits, (tabId) => agents.running(tabId), statusTellers());
  const accountIn = (tab: ChatTab) => accountFor(store.state, tab, tab.provider);
  const chatEvents: ChatEvents = {
    info: (info) => send("chatInfo", info),
    item: (tabId, item) => send("chatItem", { tabId, item }),
    reset: (tabId, items, hasEarlier) => send("chatReset", { tabId, items, hasEarlier }),
    returned: (tabId, message) => send("chatReturned", { tabId, ...message }),
    state: tabState,
    limits: (account, told) => limits.accept(account, told),
    said: (tabId, item) => void pictures.said(tabId, item),
  };
  const access = (tabId: string) => [browser, pictures].flatMap((desk) => desk.accessFor(tabId) ?? []);
  const chats = new Chats(store, jobs, (id) => moduleOf(id).chat, accountIn, chatEvents, access);
  const browser = openBrowser(store, runDir, scripts, send, (tabId) => {
    return { ...terminals.states(), ...chats.states() }[tabId];
  });
  const pictures = new PictureDesk(store, new Copies(join(dataDir, "pictures")), browser);
  const pages = new ShownPageDesk(store, new ShownPages(join(dataDir, "pages")), (tabId) => chats.itemsOf(tabId));
  void pages.tidy();
  const agentIn = (tabId: string) => agents.running(tabId);
  const accounts: AccountDesk = new AccountDesk(store, terminals, chats, limits, folders, agentIn, tell);
  const switches = new ChatSwitch(store, chats, accounts, tell);
  const watcher = new GitWatcher(store, (projectId) => send("gitChanged", { projectId }));
  const files = new FileDesk(store);
  const edits = new EditDesk(store, new Drafts(join(dataDir, "drafts")));
  const listed = new Listed(join(dataDir, "sessions.json"));
  const texts = new Texts(join(import.meta.dirname, "text-worker.js"), join(dataDir, "texts.db"));
  return {
    store,
    jobs,
    terminals,
    chats,
    listed,
    texts,
    accounts,
    switches,
    agents,
    folders,
    files,
    ...openGit(store, watcher, jobs, chats),
    edits,
    pictures,
    pages,
    browser,
    watcher,
    tell,
  };
}

type Parts = ReturnType<typeof createParts>;

/** Ends every process the core has started. */
async function stopAll({ accounts, agents, terminals, chats }: Parts): Promise<void> {
  await Promise.all([accounts.settled(), agents.close()]);
  await Promise.all([terminals.stopAll(), chats.closeAll()]);
}

/**
 * `restMs`: how long a core without an app stays after its last work; the relay on a server and tests give it.
 * `restIsUsual`: the app is not there because the user has closed it, as on a server, and not by a failure.
 */
async function start(dataDir: string, scripts: string, restMs?: number, restIsUsual = false): Promise<void> {
  const server = new Server(dataDir, await buildOf(import.meta.filename, scripts));
  // Before the state is read: only one core may work with it.
  await server.listen();
  const parts = createParts(dataDir, scripts, (event, payload) => server.emit(event, payload));
  const { store, terminals, chats, folders, accounts, browser, jobs, watcher, tell } = parts;
  watchFailures(tell);
  const leave = async () => {
    try {
      await server.close();
      browser.stop();
      jobs.dispose();
    } catch (error) {
      console.error(error);
    } finally {
      process.exit(0);
    }
  };
  /** Ends everything and then this process, whatever goes wrong on the way. */
  const finish = async (save: () => void) => {
    server.announceEnd();
    try {
      await stopAll(parts);
    } finally {
      // After the answer to the app, also if the state cannot be saved.
      setImmediate(() => void leave());
      save();
    }
  };
  let end: Promise<void> | undefined;
  /** Asked again, by the next app, it is the same end. */
  const quit = () => {
    if (!end) {
      store.saveBeforeQuit();
      end = finish(() => store.flushAtQuit());
    }
    return end;
  };
  const works = () =>
    Object.values({ ...terminals.states(), ...chats.states() }).some(
      (one) => one === "working" || one === "background",
    );
  const rest = () => {
    // Otherwise the state still says that the app has failed, so the next start restores everything and tells the user.
    end ??= finish(() => (restIsUsual ? store.flushAtQuit() : store.flush()));
    end.catch((error: Error) => console.error(error.message));
  };
  const idle = new Idle(works, rest, restMs);
  // Before the first agent is started: it joins the pipe at once.
  await browser.start().catch((error: Error) => tell(t().browser.notForAgents(error.message)));
  folders.watch().catch((error: Error) => console.error(error.message));
  accounts.start().catch((error: Error) => tell(t().accounts.notPrepared(error.message)));
  // From now on a failure is known at the next start.
  store.update(() => undefined);
  if (store.notice) tell(store.notice);
  const handlers = createHandlers(parts);
  const control = createControl(parts, quit);
  idle.begin();
  server.publish({
    page: (method, args) => dispatch(handlers, method, args),
    control,
    joined: () => {
      idle.stop();
      watcher.start();
      browser.remote.joined();
    },
    left: () => {
      // Nobody looks at the files, and reading them would keep a WSL system running.
      watcher.stop();
      handlers.stopListing();
      control.appLost();
      idle.begin();
    },
  });
}

/** One defect must not end all terminals and agents; the app itself would show such an error and go on as well. */
function watchFailures(tell: (message: string) => void): void {
  process.on("unhandledRejection", (reason) => console.error(reason));
  process.on("uncaughtException", (error) => {
    console.error(error);
    tell(t().background.error(error.message));
  });
}

const [, , dataDir, scripts, restMs, rest] = process.argv;
start(dataDir, scripts, restMs ? Number(restMs) : undefined, rest === "usual").catch((error) => {
  console.error(error);
  process.exit(1);
});
