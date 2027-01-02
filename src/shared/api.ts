import type { GroupInput, ProjectGroup } from "./groups";
import type { MachineQuestion, MachineState } from "./machines";
import type { NewProject } from "./new-project";
import type { PickedBox, PickedElement, PickView } from "./picked";
import type { PictureAsk } from "./pictures";
import type {
  FoundSessions,
  KeptSessions,
  Look,
  PastConversation,
  SavedSession,
  SessionRef,
  SystemInfo,
  TextMatch,
  TextProgress,
} from "./saved";
import type { AfterLogin, AgentCheck, LoginResult, OpenChat, OpenTerminal, SessionWorker } from "./session-choice";
import type {
  Account,
  AppState,
  ChatImage,
  ChatInfo,
  ChatItem,
  ChatReport,
  EnvId,
  FileEntry,
  GitCommit,
  GitDiff,
  GitStatus,
  PaneSplit,
  PermissionAnswer,
  Project,
  ProviderId,
  Settings,
  ShellInfo,
  SideAnswer,
  SideQuestion,
  Tab,
  TabState,
} from "./types";
import type { ReleaseNotes, UpdateState } from "./updates";

export type {
  FoundSessions,
  KeptSessions,
  Look,
  PastConversation,
  SavedSession,
  SessionRef,
  SystemInfo,
  TextMatch,
  TextProgress,
};

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type SwitchResult =
  | { status: "ok" }
  /** The agent is answering; ask the user whether to stop it. */
  | { status: "busy" }
  /** Both profiles hold conversations of this project; ask before merging. */
  | { status: "merge"; files: number; links: string[]; backupDir: string };

export interface SwitchHow {
  /** The answer that is under way may be cut off. */
  stop?: boolean;
  /** Waits for its end instead. */
  later?: boolean;
  merge?: boolean;
}

/** Who gets the work. */
export interface HandOverTo {
  projectId: string;
  provider: ProviderId;
  accountId?: string;
}

export interface HandOverHow {
  /** What matters next, in the words of the user. */
  focus?: string;
  /** The agent of the conversation writes the file, under this account. Without it the app does, from what was saved. */
  writer?: { accountId?: string };
}

export interface FileContent {
  kind: "text" | "image" | "binary" | "too-large";
  text?: string;
  dataUrl?: string;
  size: number;
  /** Changes with every change of the content; only a text has it. */
  version?: string;
  /** Whether the text can be written back without a loss. */
  editable?: boolean;
}

/** A changed text of a file that is not saved yet. */
export interface FileDraft {
  text: string;
  /** The version of the file it was made from. */
  version: string;
}

/** `changed`: the file is not the one the text was made from, and nothing has been written. */
export type SaveResult = { status: "saved"; version: string } | { status: "changed" };

export interface BrowserState {
  tabId: string;
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  /** Why the page has not been loaded. */
  error?: string;
  /** Size an agent has given the page instead of the real one. */
  size: { width: number; height: number } | null;
}

/** What agents do with the browser. */
export interface BrowserAgentsState {
  /** Browser tabs an agent works with right now. */
  driven: string[];
  /** Sites agents wait for a permission for. */
  requests: SiteRequest[];
}

/** Which build of the app this is. */
export interface AppFacts {
  version: string;
  /** Not known if it was started from the sources; with a `+` if they had been changed after it. */
  commit?: string;
  /** What is new in this version, `null` if it does not tell. */
  notes: ReleaseNotes | null;
}

/** "once" holds until the agent has finished its answer. */
export type SiteAnswer = "once" | "always" | "deny";

/** Texts for a part of a line; the first one is what the shell itself would put there. */
export interface Completion {
  from: number;
  length: number;
  names: string[];
}

export interface SiteRequest {
  id: string;
  projectId: string;
  site: string;
  /** Title of the tab with the agent that asks. */
  agent: string;
}

/** Everything the window may ask the main process to do. */
export interface Api {
  getState(): AppState;
  /** States of the tabs that have something running or have had it since the start of the app. */
  getTabStates(): Record<string, TabState>;
  updateSettings(patch: Partial<Settings>): void;
  listShells(): ShellInfo[];
  listEnvs(): EnvId[];
  pickFolder(): string | null;
  listEnvDirs(env: EnvId, path: string): { path: string; dirs: string[] };

  /** A folder that is in the list already comes into the group, too. */
  addProject(input: { path: string; env: EnvId; groupId?: string }): Project;
  /** Makes the folder and adds it. `null`: it is there already, and nothing has been changed. */
  createProject(input: NewProject): Project | null;
  updateProject(id: string, patch: Partial<Omit<Project, "id" | "env" | "path">>): void;
  removeProject(id: string): void;
  /** Puts projects into a group, or out of all with `null`, and in this order. */
  placeProjects(groupId: string | null, ids: string[]): void;
  addGroup(group: GroupInput): ProjectGroup;
  updateGroup(id: string, patch: Partial<GroupInput & Pick<ProjectGroup, "folded">>): void;
  /** Its projects stay, without a group. */
  removeGroup(id: string): void;
  reorderGroups(ids: string[]): void;
  /** Inactive: everything in the project ends, its tabs stay. The way back also shows the project. */
  setProjectInactive(id: string, inactive: boolean): void;
  setActiveProject(id: string): void;

  /** Without `accountId` a tab follows the account of its project. */
  openTerminal(projectId: string, options: OpenTerminal): Tab;
  /** Shows the tab of a saved command and starts the command, unless it runs. */
  openCommand(projectId: string, commandId: string): Tab;
  openChat(projectId: string, options: OpenChat): Tab;
  openBrowser(projectId: string, url?: string): Tab;
  openFile(projectId: string, path: string): Tab;
  openDiff(projectId: string, commit: string | null, file?: string): Tab;
  /** Closes a tab with all its panes. */
  closeTab(tabId: string): void;
  /** Opens a shell like that of the terminal next to it. */
  splitPane(tabId: string, side: PaneSplit["side"]): Tab;
  /** Closes one pane; the last one is the tab itself. */
  closePane(tabId: string): void;
  setActivePane(tabId: string): void;
  /** `path` leads to a split in the layout of the tab, `share` is that of its first part. */
  resizePanes(tabId: string, path: ("first" | "second")[], share: number): void;
  setActiveTab(projectId: string, tabId: string): void;
  reorderTabs(projectId: string, ids: string[]): void;
  renameTab(tabId: string, title: string): void;

  /**
   * Starts the shell if needed. `end` is the position in the output after `data`, see `termData`.
   * `replay` means the output was already shown once, so questions in it must not be answered again.
   */
  termAttach(
    tabId: string,
    size: { cols: number; rows: number },
  ): { data: string; end: number; running: boolean; replay: boolean };
  /** The window has shown this many characters; output pauses while too much of it is waiting. */
  termAck(tabId: string, length: number): void;
  termWrite(tabId: string, data: string): void;
  termResize(tabId: string, cols: number, rows: number): void;
  /** The input field: puts its text into the line of the shell and, with `enter`, runs it. */
  termSubmit(tabId: string, text: string, enter: boolean): void;
  /**
   * Takes back what was typed into the line of the shell itself. This and the next two return `null` if the shell does
   * not wait for a command.
   */
  termTake(tabId: string): string | null;
  /** `again`: the same request has just changed nothing. */
  termComplete(tabId: string, text: string, place: number, again: boolean): Completion | null;
  /** Commands of the shell, the last one at the end. */
  termHistory(tabId: string): string[] | null;
  /** Gives up the command that is not finished, clears the screen or ends the shell. */
  termPress(tabId: string, key: "cancel" | "clear" | "leave"): void;
  termRestart(tabId: string): void;
  termStop(tabId: string): void;
  /** Starts the saved command of the tab, or starts it again. */
  termRun(tabId: string): void;
  /** Saves a clipboard image and returns its path as the tab's environment sees it. */
  saveImage(tabId: string, image: ChatImage): string;
  /** Translates dropped Windows paths for the tab's environment. */
  translatePaths(tabId: string, paths: string[]): string[];

  chatOpen(tabId: string): { info: ChatInfo; items: ChatItem[] };
  /** Older messages than those that are shown; empty if there are none. */
  chatEarlier(tabId: string): { items: ChatItem[]; hasEarlier: boolean };
  /** A picture as a data URL, or `null` if it is not there any more. */
  chatPicture(tabId: string, picture: PictureAsk): string | null;
  /** Opens the page an agent has shown with this item in a tab of its own. */
  openPage(tabId: string, itemId: string): Tab;
  /** The text of the page in such a tab, or `null` if it is not there any more. */
  readPage(tabId: string): string | null;
  chatSend(tabId: string, message: { text: string; images: ChatImage[] }): void;
  /** Keeps the text that is not sent yet. */
  chatDraft(tabId: string, text: string): void;
  /** Keeps a text the user has put aside, or with an empty one nothing any more. */
  chatShelf(tabId: string, text: string): void;
  /** Hides the list of the agent until its next change. */
  chatCloseTasks(tabId: string): void;
  chatInterrupt(tabId: string): void;
  /** Ends one piece of the work in the background. */
  chatStopWork(tabId: string, workId: string): void;
  /** Lets a message that waits for the end of the answer go into it. */
  chatSendNow(tabId: string, itemId: string): void;
  /** Puts a message the agent has not begun with back into the field. */
  chatTakeBack(tabId: string, itemId: string): void;
  chatAnswer(tabId: string, itemId: string, answer: PermissionAnswer): void;
  chatConfigure(tabId: string, patch: { model?: string; effort?: string; permissionMode?: string }): void;
  /** Starts the agent of the chat again after it has failed. */
  chatRestart(tabId: string): void;
  /** Lets another account go on with the conversation. */
  chatSwitch(tabId: string, to: SessionWorker, how?: SwitchHow): SwitchResult;
  /** The change that waits for the end of the answer is not wanted any more. */
  chatStay(tabId: string): void;
  /** What the agent tells about its account and its session, or `null` if it is not running. */
  chatReport(tabId: string): ChatReport | null;
  /** Asks beside the conversation; the agent does not stop its work for it. */
  chatAside(tabId: string, question: SideQuestion): SideAnswer;
  /** Gives up the side question that has no answer yet. */
  chatAsideStop(tabId: string): void;
  chatToTerminal(tabId: string): Tab;
  terminalToChat(tabId: string): Tab;
  /** Windows and the systems of WSL, without those the user has hidden. The page knows the servers. */
  listSystems(): SystemInfo[];
  /** Whether the conversations of this system are looked for the next time. */
  skipSystem(env: EnvId, isSkipped: boolean): void;
  /** What has been found before, in one system or in all of this computer. No system is started for it. */
  keptSessions(env?: EnvId): KeptSessions[];
  /**
   * Saved conversations of a project, or all of an environment. A system that is not running is started only with
   * `mayStart`.
   */
  listSessions(where: { projectId: string } | { env: EnvId }, provider: ProviderId, mayStart?: boolean): FoundSessions;
  /** Stops those that are being read now, in one system or in all. */
  stopListing(env?: EnvId): void;
  /**
   * Reads for about a second what the conversations found by `listSessions` have that is not in the index of texts. To be
   * asked again until nothing is left; `stopListing` ends it early. `isAnew` also tries files that could not be read before.
   */
  readTexts(where: { projectId: string } | { env: EnvId }, provider: ProviderId, isAnew?: boolean): TextProgress;
  /**
   * The conversations in which one message has all of these words, or parts of words; up to `LONGEST_QUERY` letters. Those
   * of a server, or without it of this computer.
   */
  findTexts(query: string, server?: EnvId): TextMatch[];
  /** Bytes the index takes on the disk. */
  textsSize(): number;
  clearTexts(): void;
  /** Those of the folders that are not there any more. One that cannot be reached now is none of them. */
  goneFolders(env: EnvId, folders: string[]): string[];
  /** The name and the archive are those of all copies. */
  renameSession(session: SessionRef, title: string): void;
  archiveSession(session: SessionRef, archived: boolean): void;
  /** Fails if an agent that goes on with it in this folder would take another copy. */
  checkSession(session: SessionRef & { folder: string }): void;
  /** For good, and only this copy. `older`: the others of the same chat. Returns those that have stayed. */
  deleteSession(session: SessionRef, older?: SessionRef[]): { sessionId: string; reason: string }[];
  /** The end of a saved conversation. `lookId` is a new number for this look, which takes the place of the one before. */
  lookInto(lookId: string, session: SessionRef & { folder: string }): Look;
  /** What is before the messages that are shown. */
  lookEarlier(lookId: string): Look;
  lookPicture(lookId: string, picture: PictureAsk): string | null;
  lookAway(lookId: string): void;
  /** Writes a conversation into a file of a project and opens a new chat there that is to read it. */
  handOver(past: PastConversation, to: HandOverTo, how: HandOverHow): Tab;
  /** Gives up the agent that writes about this conversation. */
  stopHandOver(sessionId: string): void;

  /** Adds the profiles of all agents that already exist here; systems that are stopped or do not answer are skipped. */
  discoverAccounts(): { found: number; skipped: EnvId[] };
  addAccount(input: { provider: ProviderId; env: EnvId; name: string }): Account;
  /** Empty letters or an empty colour bring the usual sign back. */
  updateAccount(id: string, patch: { name?: string; letters?: string; color?: string }): void;
  /** The profile folder stays on disk. */
  removeAccount(id: string): void;
  /** Opens a login that belongs to no project, see `NO_PROJECT`. Without an account it is that of the usual profile. */
  openLogin(env: EnvId, who: SessionWorker): Tab;
  /** Opens a tab for the login that this session needs. */
  loginFor(projectId: string, next: AfterLogin): Tab;
  checkLogin(tabId: string): LoginResult;
  /** Begins a login on a server anew, through the browser of this computer or with a code. */
  changeLogin(tabId: string, byBrowser: boolean): void;
  /** The session is not wanted any more, and the tab is only for the login. */
  forgetNext(tabId: string): void;
  checkAgent(env: EnvId, provider: ProviderId, accountId?: string): AgentCheck;
  /** The version of the program, or `null` if it does not tell. No system is started for it. */
  agentVersion(env: EnvId, provider: ProviderId): string | null;
  refreshLimits(accountIds: string[], force?: boolean): void;
  /** Changes the account of the project, or with `tabId` only that of one tab. */
  switchAccount(
    projectId: string,
    accountId: string,
    options?: { stop?: boolean; merge?: boolean; tabId?: string },
  ): SwitchResult;
  /** Makes the conversations of the project common with this account, so that a tab can be opened under it. */
  shareAccount(projectId: string, accountId: string, options?: { merge?: boolean }): SwitchResult;

  listDir(projectId: string, path: string): FileEntry[];
  readFile(projectId: string, path: string): FileContent;
  /** Writes the file of the tab; `version` is the one the text was made from, `null` writes in any case. */
  saveFile(tabId: string, text: string, version: string | null): SaveResult;
  /** Keeps a changed text of the tab for the next start of the window or the app, `null` forgets it. */
  fileDraft(tabId: string, draft: FileDraft | null): void;
  readDraft(tabId: string): FileDraft | null;
  searchFiles(projectId: string, query: string): string[];
  /**
   * Which of the names a program has printed in a terminal are files, counted from the folder of its shell and from
   * that of the project; a file of the project gets its relative path.
   */
  existingFiles(tabId: string, names: string[]): (string | null)[];
  /** Full paths of files of the project as the shell or the agent of the tab sees them. */
  projectPathsFor(tabId: string, paths: string[]): string[];
  openInEditor(projectId: string, path: string): void;
  revealFile(projectId: string, path: string): void;

  gitStatus(projectId: string): GitStatus;
  gitBranches(projectId: string): string[];
  gitCheckout(projectId: string, branch: string): void;
  /** The last commits, at most `count` of them. */
  gitLog(projectId: string, count: number): GitCommit[];
  gitDiff(projectId: string, commit: string | null, file?: string): GitDiff;

  browserLayout(tabId: string, rect: Rect | null): void;
  browserNavigate(tabId: string, url: string): void;
  browserAction(tabId: string, action: "back" | "forward" | "reload" | "devtools" | "realSize"): void;
  browserState(tabId: string): BrowserState | null;
  /** What is seen of the page. */
  browserShot(tabId: string): ChatImage;
  /** The page stands still, so that the user can choose elements in a picture of it. The points belong to the page. */
  browserPick(tabId: string): PickView;
  browserPickAt(tabId: string, x: number, y: number): PickedBox | null;
  browserPickScroll(tabId: string, x: number, y: number, right: number, down: number): PickView;
  browserPickTake(tabId: string, element: number): PickedElement;
  browserPickEnd(tabId: string): void;
  browserAgents(): BrowserAgentsState;
  /** Takes the page back from the agents until they get their next message. */
  browserTake(tabId: string): void;
  answerSite(requestId: string, answer: SiteAnswer): void;

  appFacts(): AppFacts;
  /** Shows the folder with the logs of the app in the file manager. */
  openLogs(): void;
  updateState(): UpdateState;
  /** Asks whether there is a newer version. The answer comes with the event `update`, as with the calls below. */
  checkUpdates(): void;
  /** Downloads the newer version and prepares it as far as possible while the app works. */
  loadUpdate(): void;
  /** Gives up the download. */
  cancelUpdate(): void;
  /** Does not offer the version any more until the next check. */
  postponeUpdate(): void;
  /** Ends the app and everything in it, puts the version that is ready in its place and starts the app again. */
  restartToUpdate(): void;
  openLink(url: string): void;
  clipboardImage(): ChatImage | null;
  clipboardWrite(text: string): void;
  clipboardRead(): string;
  /** Loads a picture of the web, as a data URL. Only after a click: its server learns that the chat is read. */
  webPicture(url: string): string;
  /** The sign on the icon in the taskbar: a small PNG as a data URL, and what it says. */
  setBadge(badge: { picture: string; words: string } | null): void;
  /** The answer to `closing`: everything the user has typed has been given to the app. */
  readyToClose(): void;

  /** Of the servers the app has tried to connect since its start. */
  machineStates(): MachineState[];
  machineQuestions(): MachineQuestion[];
  /** Names from the settings of `ssh`. */
  machineHosts(): string[];
  connectMachine(id: string): void;
  /** What runs on the server goes on. */
  disconnectMachine(id: string): void;
  /** Ends everything that runs there, and then the connection. */
  stopMachine(id: string): void;
  /** The core of another version there is not waited for any more. */
  replaceCore(id: string): void;
  /** `null`: no answer, so the connection is given up. */
  answerMachine(questionId: string, answer: string | null): void;
  pickKeyFile(): string | null;
}

/** Everything the main process tells the window. */
export interface Events {
  state: AppState;
  /** The app is about to end and waits a moment for `readyToClose`. */
  closing: null;
  /** Something went wrong without a call of the window. */
  problem: { message: string };
  /** `acted`: an agent has worked in the tab since it rested last, and not only a command or the start of an agent. */
  tabState: { tabId: string; state: TabState; acted: boolean };
  /** `start` is the position of `data` in the whole output of the tab. */
  termData: { tabId: string; data: string; start: number };
  termReset: { tabId: string };
  termExit: { tabId: string; code: number };
  chatInfo: ChatInfo;
  chatItem: { tabId: string; item: ChatItem };
  chatReset: { tabId: string; items: ChatItem[]; hasEarlier: boolean };
  /** The agent has ended before it has taken this message, so it goes back to the text field. */
  chatReturned: { tabId: string; text: string; images: ChatImage[] };
  browserState: BrowserState;
  browserAgents: BrowserAgentsState;
  /** The key for the settings was pressed in a page of the browser, where the window does not hear it. */
  settingsKey: null;
  /** The user has clicked into a page of an agent in a chat, where the window does not hear it. */
  pageClicked: null;
  /** How high the content of a closed frame is, or 0 if it could draw nothing. */
  pageDrawn: { url: string; height: number };
  /** What is known about newer versions of the app. */
  update: UpdateState;
  gitChanged: { projectId: string };
  machines: MachineState[];
  /** All that wait for an answer now. */
  machineQuestions: MachineQuestion[];
}

export type Invoke = <K extends keyof Api>(
  method: K,
  ...args: Parameters<Api[K]>
) => Promise<Awaited<ReturnType<Api[K]>>>;

export interface Bridge {
  invoke: Invoke;
  on<K extends keyof Events>(event: K, listener: (payload: Events[K]) => void): () => void;
  /** Real path of a dropped file; the renderer cannot read it otherwise. */
  pathOf(file: File): string;
  /** The computer the app runs on. */
  host: EnvId;
  /** Build number of Windows; the terminal works around the console of older ones. Zero on Linux. */
  windowsBuild: number;
}
