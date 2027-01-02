import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { shellEnv } from "@shared/accounts";
import { setOwnAgents } from "@shared/agents";
import type { SessionRef } from "@shared/api";
import { usualShell } from "@shared/env";
import { restingTabs } from "@shared/inactive";
import { ownProjects } from "@shared/machines";
import { setLanguage, t } from "@shared/texts";
import { translateNames } from "@shared/texts/names";
import type { ChatImage, EnvId, Project, TerminalTab } from "@shared/types";
import type { TabFolders } from "../accounts/status";
import type { Chats } from "../chat/chats";
import type { Listed } from "../chat/listed";
import type { Texts } from "../chat/texts";
import { host } from "../env/host";
import { listDistros } from "../env/run";
import type { Store } from "../store";
import { listShells, pathForShell } from "../terminal/shells";
import type { Terminals } from "../terminal/terminals";
import type { AccountDesk } from "./accounts";
import { agentVersion, checkAgent } from "./agent-checks";
import type { AgentWatch } from "./agent-watch";
import type { BrowserDesk } from "./browser";
import type { ChatSwitch } from "./chat-switch";
import { ChatDesk, showOpen } from "./chats";
import { openCommand, runCommand } from "./commands";
import type { Describing } from "./describing";
import type { CoreHandlers } from "./dispatch";
import type { EditDesk } from "./edits";
import type { FileDesk } from "./files";
import type { GitDesk } from "./git";
import { groupHandlers } from "./groups";
import { InactiveProjects } from "./inactive";
import { forgetMachines, keepLooks, keepWish } from "./machine-projects";
import { removePane, removeWholeTab, resizePanes, setActivePane, splitPane } from "./panes";
import { pathsForTab } from "./paths";
import type { PictureDesk } from "./pictures";
import { activate, addProject, createProject, listEnvDirs, updateProject } from "./projects";
import { Searches } from "./searches";
import { sessionHandlers } from "./sessions";
import type { ShownPageDesk } from "./shown-pages";
import { openTerminalTab, removeProject, reorderTabs, setActiveTab } from "./tabs";
import { textHandlers } from "./texts";
import { rememberChoice, rememberPast, rememberRecent } from "./uses";

function terminalTab(store: Store, tabId: string): TerminalTab {
  const tab = store.tab(tabId);
  if (tab.kind !== "terminal") throw new Error(t().common.notTerminal);
  return tab;
}

async function saveImage(tab: TerminalTab, image: ChatImage): Promise<string> {
  // All users of a computer with Linux share the temporary folder; one made in this way is open to nobody else.
  const folder = await mkdtemp(join(tmpdir(), "ADE-"));
  const file = join(folder, `${randomUUID()}.${image.mediaType.slice("image/".length)}`);
  await writeFile(file, Buffer.from(image.base64, "base64"));
  return pathForShell(tab.shell, file);
}

async function openTerminal(store: Store, projectId: string, wanted: string | undefined, accountId?: string) {
  const { env } = store.project(projectId);
  const shell = wanted ?? usualShell(env);
  return openTerminalTab(store, projectId, shell, await shellName(shell), accountId ? { accountId } : {});
}

/** Fails if there is no such shell. */
async function shellName(shell: string): Promise<string> {
  const known = (await listShells([])).find((info) => info.id === shell);
  if (!known) throw new Error(t().shell.notFound(shell));
  return known.name;
}

export interface Parts {
  store: Store;
  terminals: Terminals;
  chats: Chats;
  listed: Listed;
  texts: Texts;
  accounts: AccountDesk;
  switches: ChatSwitch;
  agents: AgentWatch;
  folders: TabFolders;
  files: FileDesk;
  git: GitDesk;
  describing: Describing;
  edits: EditDesk;
  pictures: PictureDesk;
  pages: ShownPageDesk;
  browser: BrowserDesk;
  /** Shows a problem to the user. */
  tell(message: string): void;
}

/** An agent whose browser the user has taken gets it back with their next message. */
function userWrites(
  { browser, terminals }: Parts,
  { chatSend }: Pick<CoreHandlers, "chatSend">,
): Pick<CoreHandlers, "chatSend" | "termWrite" | "termSubmit"> {
  return {
    chatSend: (tabId, message) => {
      browser.userWrote(tabId);
      return chatSend(tabId, message);
    },
    termWrite: (tabId, data) => {
      browser.userTyped(tabId, data);
      terminals.write(tabId, data);
    },
    // A command may start an agent and give it its first message.
    termSubmit: (tabId, text, enter) => {
      if (enter) browser.userWrote(tabId);
      return terminals.line(tabId).submit(text, enter);
    },
  };
}

type TerminalMethod =
  | "termAttach"
  | "termAck"
  | "termResize"
  | "termTake"
  | "termComplete"
  | "termHistory"
  | "termPress"
  | "termRestart"
  | "termRun"
  | "termStop";

const terminalHandlers = ({ store, terminals, agents }: Parts): Pick<CoreHandlers, TerminalMethod> => ({
  termAttach: (tabId, size) => terminals.attach(tabId, size),
  termAck: (tabId, length) => terminals.ack(tabId, length),
  termResize: (tabId, cols, rows) => terminals.resize(tabId, { cols, rows }),
  termTake: (tabId) => terminals.line(tabId).take(),
  termComplete: (tabId, text, place, again) => terminals.line(tabId).complete(text, place, again),
  termHistory: (tabId) => terminals.line(tabId).history(),
  termPress: (tabId, key) => terminals.line(tabId).press(key),
  termRestart: (tabId) => terminals.restart(tabId),
  termRun: (tabId) => runCommand(store, terminals, tabId),
  termStop: async (tabId) => {
    // The user has ended the agent, so there is nothing to go on with, also if the app itself ends meanwhile.
    agents.changed(tabId, false);
    await terminals.stop(tabId);
    // Until its end the agent may have shown itself once more.
    agents.changed(tabId, false);
  },
});

type SavedMethod = "updateSettings" | keyof ReturnType<typeof sessionHandlers> | keyof ReturnType<typeof textHandlers>;

/** The saved conversations with their texts, and the settings, which also tell whether there is an index of these. */
function savedHandlers(parts: Parts): Pick<CoreHandlers, SavedMethod> {
  const { store, browser } = parts;
  const own = { ...parts, searches: new Searches() };
  const texts = textHandlers(own);
  const sessions = sessionHandlers(own);
  return {
    ...sessions,
    ...texts,
    deleteSession: async (session, older = []) => {
      const left = await sessions.deleteSession(session, older);
      const isLeft = (one: SessionRef) => left.some(({ sessionId }) => sessionId === one.sessionId);
      await Promise.all([session, ...older].map((one) => isLeft(one) || parts.pictures.forget(one.sessionId)));
      return left;
    },
    updateSettings: async (patch) => {
      if (patch.language) setLanguage(patch.language);
      if (patch.ownAgents) setOwnAgents(patch.ownAgents);
      store.update((state) => {
        Object.assign(state.settings, patch);
        if (patch.machines) forgetMachines(state);
        if (patch.language) translateNames(state);
      });
      if (patch.agentBrowser !== undefined) browser.settingsChanged();
      if (patch.searchTexts === false) await texts.clearTexts();
    },
  };
}

/** The pictures of an open chat and of a saved one that is looked into. */
function pictureHandlers(
  { store, chats, pictures }: Parts,
  desk: Pick<ChatDesk, "lookedAt">,
): Pick<CoreHandlers, "chatPicture" | "lookPicture"> {
  return {
    chatPicture: async (tabId, ask) => {
      const tab = store.tab(tabId);
      if (tab.kind !== "chat") throw new Error(t().common.notChat);
      return pictures.picture(pictures.placeOf(tab), await chats.itemsOf(tabId), ask);
    },
    lookPicture: (lookId, ask) => {
      const { place, items } = desk.lookedAt(lookId);
      return pictures.picture(place, items, ask);
    },
  };
}

type TabMethod =
  | "openTerminal"
  | "openCommand"
  | "closeTab"
  | "splitPane"
  | "closePane"
  | "setActivePane"
  | "resizePanes"
  | "setActiveTab"
  | "reorderTabs"
  | "renameTab";

/** `end` stops what runs in a tab that has already been taken away. */
function tabHandlers(
  { store, terminals, accounts, browser }: Parts,
  inactive: InactiveProjects,
  end: (tabId: string) => Promise<void>,
): Pick<CoreHandlers, TabMethod> {
  return {
    openTerminal: async (projectId, { shell, agent, accountId, sessionId, title }) => {
      const project = store.project(projectId);
      if (agent && sessionId) {
        const open = await showOpen(store, inactive, sessionId);
        return open ?? accounts.openAgent(project, agent, accountId, { sessionId, title });
      }
      if (agent) {
        const tab = accounts.openAgent(project, agent, accountId);
        rememberChoice(store, tab);
        return tab;
      }
      const env = shell === undefined ? project.env : shellEnv(shell);
      if (accountId && env !== project.env) throw new Error(t().common.otherEnv);
      const tab = await openTerminal(store, projectId, shell, accounts.ownAccount(project, accountId));
      // The usual one is a click away in any case.
      if (shell && shell !== usualShell(project.env)) rememberRecent(store, projectId, { shell });
      return tab;
    },
    openCommand: async (projectId, commandId) => {
      const tab = await openCommand(store, terminals, projectId, commandId);
      rememberRecent(store, projectId, { commandId });
      return tab;
    },
    closeTab: async (tabId) => {
      // A second click may come before the window has learnt about the first one.
      if (!store.state.tabs.some(({ id }) => id === tabId)) return;
      // The tab disappears at once; ending its processes may take seconds.
      const removed = removeWholeTab(store, tabId);
      rememberPast(store, removed);
      await Promise.all(removed.map(({ id }) => end(id)));
    },
    splitPane: async (tabId, side) => splitPane(store, tabId, side, await shellName(terminalTab(store, tabId).shell)),
    closePane: async (tabId) => {
      // As in `closeTab`.
      if (!store.state.tabs.some(({ id }) => id === tabId)) return;
      const pane = terminalTab(store, tabId);
      rememberPast(store, [pane]);
      removePane(store, pane.id);
      await end(tabId);
    },
    setActivePane: (tabId) => setActivePane(store, tabId),
    resizePanes: (tabId, path, share) => resizePanes(store, tabId, path, share),
    setActiveTab: async (projectId, tabId) => {
      await inactive.bringBack(projectId);
      setActiveTab(store, projectId, tabId);
      browser.shown(store.tab(tabId));
    },
    reorderTabs: (projectId, ids) => reorderTabs(store, projectId, ids),
    renameTab: (tabId, title) => {
      const tab = store.tab(tabId);
      store.update(() => {
        Object.assign(tab, { title, renamed: true });
      });
    },
  };
}

export function createHandlers(parts: Parts): CoreHandlers {
  const { store, terminals, chats, accounts, agents, folders, files, edits, browser, tell } = parts;
  /** Ends what runs in a tab that has already been taken away. */
  const end = async (tabId: string) => {
    browser.close(tabId);
    await Promise.all([terminals.close(tabId), chats.close(tabId)]);
    await folders.remove(tabId);
    edits.closed(tabId);
    await parts.pages.tidy();
  };
  const inactive = new InactiveProjects(store, {
    rest: async (tabId) => {
      browser.close(tabId);
      await chats.rest(tabId);
    },
    lastLook: (tabIds) => agents.lastLook(tabIds),
    stop: (tabId) => terminals.close(tabId),
  });
  const shown = async (project: Project): Promise<Project> => {
    // The folder may be that of a project that was put aside.
    await inactive.bringBack(project.id);
    await accounts.projectAdded(project);
    return project;
  };
  const desk = new ChatDesk(store, chats, terminals, agents, accounts, tell, inactive);
  const talk = desk.handlers();
  return {
    ...accounts.handlers(),
    ...parts.switches.handlers(),
    ...talk,
    ...pictureHandlers(parts, desk),
    ...savedHandlers(parts),
    ...userWrites(parts, talk),
    ...files.handlers(),
    ...parts.git.handlers(),
    ...parts.describing.handlers(),
    ...parts.pages.handlers(),
    ...edits.handlers(),
    ...browser.handlers(),
    getState: () => store.state,
    getTabStates: () => {
      const states = { ...terminals.states(), ...chats.states() };
      for (const tabId of Object.keys(states)) if (browser.isWaiting(tabId)) states[tabId] = "attention";
      for (const tabId of restingTabs(store.state)) delete states[tabId];
      return states;
    },
    listShells: () => listShells(store.state.settings.hiddenDistros),
    listEnvs: async () => [host.env, ...(await listDistros()).map((name): EnvId => `wsl:${name}`)],
    listEnvDirs,
    checkAgent: (env, provider, accountId) => checkAgent(store, env, provider, accountId),
    agentVersion,

    addProject: async (input) => shown(await addProject(store, input)),
    createProject: async (input) => {
      const project = await createProject(store, input, tell);
      return project && shown(project);
    },
    updateProject: (id, patch) => {
      if (!keepLooks(store, id, patch)) updateProject(store, id, patch);
    },
    removeProject: async (id) => {
      if (keepWish(store, id, "remove")) return;
      // The project goes first: nothing new can be started in it while its processes are ending.
      rememberPast(
        store,
        store.state.tabs.filter(({ projectId }) => projectId === id),
      );
      const tabs = removeProject(store, id);
      await Promise.all(tabs.map((tab) => end(tab.id)));
    },
    ...groupHandlers(store),
    ...inactive.handlers(),
    setActiveProject: async (id) => {
      // In one of a server the core there has the say.
      if (ownProjects(store.state.projects).some((one) => one.id === id)) await inactive.bringBack(id);
      activate(store, id);
    },

    ...tabHandlers(parts, inactive, end),
    ...terminalHandlers(parts),
    saveImage: (tabId, image) => saveImage(terminalTab(store, tabId), image),
    translatePaths: (tabId, paths) => pathsForTab(store, tabId, paths),
  };
}
