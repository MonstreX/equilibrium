import type { OwnAgent, ProviderId } from "./agents";
import type { SoundChoice } from "./alerts";
import type { Arrangement } from "./arrangement";
import type { ProjectGroup } from "./groups";
import type { AfterLogin, Chain, ChatPart, PastUse, Recent, SessionWorker } from "./session-choice";
import type { UpdatePeriod } from "./updates";

export type { ChatImage, ChatItem, ChatQuestion } from "./items";

/** What it means is asked in `env.ts`. */
export type EnvId = "win" | "linux" | `wsl:${string}`;
export type { ProviderId };

export interface SavedCommand {
  id: string;
  name: string;
  command: string;
  /** A shell from `ShellInfo`, so the environment too. */
  shell: string;
  /** Native to the shell, or relative to the folder of the project, which it is without this. */
  cwd?: string;
}

export interface PaneSplit {
  /** Where the second part is. */
  side: "right" | "down";
  /** Of the first part, 0–1. */
  share: number;
  first: PaneLayout;
  second: PaneLayout;
}

/** The panes of a tab: the id of a terminal, or two parts of the area. */
export type PaneLayout = string | PaneSplit;

export interface Project {
  id: string;
  name: string;
  /** Native to the environment: `E:\dev\x` or `/home/me/x`. */
  path: string;
  env: EnvId;
  color: string;
  /** Data URL of an icon found in the project, if any. */
  icon?: string;
  /** The agent the user has worked with last. */
  provider: ProviderId;
  accounts: Partial<Record<ProviderId, string>>;
  commands: SavedCommand[];
  /** Sites the agent may use in the built-in browser without asking. */
  allowedSites: string[];
  /** What the user has opened last, the newest first. */
  recent?: Recent[];
  /** Without it the project is in no group. */
  groupId?: string;
  /** The user has put the project aside: nothing runs in it. */
  inactive?: boolean;
}

export interface Account {
  id: string;
  provider: ProviderId;
  env: EnvId;
  name: string;
  /** Profile folder, native to the environment. `null` is the provider's default profile. */
  dir: string | null;
  /** The user has given the name. */
  renamed?: boolean;
}

export interface AccountStatus {
  accountId: string;
  loggedIn: boolean;
  email?: string;
  plan?: string;
  error?: string;
}

export interface LimitWindow {
  /** 0–100 */
  usedPercent: number;
  /** Unix milliseconds. */
  resetsAt: number | null;
}

export interface Limits {
  accountId: string;
  fiveHour?: LimitWindow;
  weekly?: LimitWindow;
  /** Unix milliseconds of the last successful reading. */
  updatedAt: number;
}

/** `background`: the answer has ended, but something the agent has started goes on. */
export type TabState = "idle" | "background" | "working" | "attention" | "exited" | "error";

interface TabBase {
  id: string;
  projectId: string;
  title: string;
  /** The user has given the title. */
  renamed?: boolean;
  /** The title comes from the conversation: from its first message or its own name. */
  titled?: boolean;
}

/** A tab with an agent, or a shell where one can be started. */
interface WorkTab extends TabBase {
  /** The account of this tab; without it the tab follows the account of its project. */
  accountId?: string;
  /** The same for the other agent: a plain shell is for both. */
  otherAccountId?: string;
  /** How much of the context of its agent is filled, 0–100. */
  context?: number;
}

export interface TerminalTab extends WorkTab {
  kind: "terminal";
  shell: string;
  /** Set when the tab runs an agent rather than a plain shell. Draft and options wait for the return to a chat. */
  agent?: {
    provider: ProviderId;
    sessionId?: string;
    draft?: string;
    options?: Pick<ChatTab, "model" | "effort" | "permissionMode">;
  };
  /** The agent of the tab has ended and its shell goes on. A new shell starts the agent again. */
  agentEnded?: boolean;
  /** Set when the tab was opened to log in to its account. */
  login?: boolean;
  /** The session that opens in the place of this tab after the login, or the tab that goes on then. */
  next?: AfterLogin;
  /** The saved command of the project the tab is for. It starts only when the user asks for it. */
  commandId?: string;
  /** This terminal is a pane of another tab. */
  paneOf?: string;
  /** Set for a tab that is split; its own terminal is one of the panes. */
  panes?: PaneLayout;
  /** The pane the user has worked in last. */
  activePane?: string;
  /** Folder of the shell at its last prompt, native to the shell. */
  cwd?: string;
  /**
   * Conversation of an agent that runs in the shell now, unless it is the one in `agent`. Gone when the agent ends.
   * Without a provider it is one of Claude Code.
   */
  running?: { sessionId: string; cwd: string; provider?: ProviderId };
}

/** A step the agent has set itself. */
export interface AgentTask {
  id: string;
  text: string;
  /** The same as something that goes on, such as "Running the tests". */
  doing: string;
  status: "pending" | "in_progress" | "completed";
  /** It was done with all others when the user went on, and is shown again only if the agent opens it again. */
  past?: boolean;
}

export interface ChatTab extends WorkTab, ChatPart {
  /** The beginning of the last answer when its project was put aside, for the preview there. */
  last?: string;
  kind: "chat";
  /** What other agents have done in it before; the part that goes on is the tab itself. */
  before?: ChatPart[];
  /** Who goes on with the conversation as soon as the agent has finished. */
  switchTo?: SessionWorker;
  /** Text the user has typed but not sent yet. */
  draft?: string;
  /** Messages the agent has not taken yet. They are not in its files, so its end would lose them. */
  waiting?: { id: string; text: string }[];
  /** The list of the agent as it is now. */
  tasks?: AgentTask[];
  /** The user has closed the list as it is now; its next change shows it again. */
  tasksClosed?: boolean;
}

export interface BrowserTab extends TabBase {
  kind: "browser";
  url: string;
}

export interface FileTab extends TabBase {
  kind: "file";
  path: string;
  /** The app keeps a changed text that is not in the file yet. */
  unsaved?: boolean;
}

export interface DiffTab extends TabBase {
  kind: "diff";
  /** Commit hash, or `null` for uncommitted changes. */
  commit: string | null;
  file?: string;
}

export type Tab = TerminalTab | ChatTab | BrowserTab | FileTab | DiffTab;

export interface ThemeColors {
  background: string;
  surface: string;
  text: string;
  accent: string;
  selection: string;
  cursor: string;
  /** black…white, then bright black…bright white */
  ansi: string[];
}

export interface Theme {
  id: string;
  name: string;
  dark: boolean;
  colors: ThemeColors;
  /** Shiki theme used for code and diffs. */
  syntax: string;
  /** Set on edited copies of built-in themes. */
  basedOn?: string;
}

export type Language = "en" | "ru";

export interface Settings {
  language: Language;
  /** Theme id, or `system`. */
  theme: string;
  customThemes: Theme[];
  uiFont: string;
  uiFontSize: number;
  monoFont: string;
  monoFontSize: number;
  lineHeight: number;
  /** An empty font is that of the interface, in terminals that of the code, see `sections.ts`. */
  chatFont: string;
  chatFontSize: number;
  terminalFont: string;
  terminalFontSize: number;
  arrangement: Arrangement;
  /** A change side by side or one under the other. */
  diffColumns: 1 | 2;
  leftWidth: number;
  rightWidth: number;
  leftHidden: boolean;
  rightHidden: boolean;
  /** The line under the central area. */
  statusBar: boolean;
  /** Where the bars of limits and context are shown. */
  usageInProjects: boolean;
  usageInTabs: boolean;
  usageInChat: boolean;
  hiddenDistros: string[];
  /** Agents the app does not offer. */
  agentsOff: string[];
  ownAgents: OwnAgent[];
  /** Shells that can take their commands from a field of the app, as in Warp. */
  commandField: boolean;
  /** Ask before a chat or a terminal is closed; `busy`: only while an agent or a command works in it. */
  confirmClose: "always" | "busy" | "never";
  copyOnSelect: boolean;
  sendWith: "enter" | "ctrlEnter";
  /** Scroll to the newest lines of an answer while the user is at its end. */
  followAnswer: boolean;
  foldActions: boolean;
  /** Edits and thoughts of the agent are open without a click. */
  openEdits: boolean;
  showThoughts: boolean;
  /** Ask before several lines go into a shell that would run them at once. */
  pasteWarning: boolean;
  /** Permission modes of new chats; empty: what the settings of the agent say. */
  claudeMode: string;
  codexMode: string;
  /** Agents in terminals go on by themselves after a restart. */
  resumeSessions: boolean;
  /** Agents in chats get the tools for a list of tasks: new versions do not offer them by themselves. */
  agentTasks: boolean;
  /** Icons in the lists of files; `mono` is the set of JetBrains without colours. */
  fileIcons: "jetbrains" | "material" | "mono" | "none";
  wrapLines: boolean;
  /** Markdown files open as their plain text. */
  markdownSource: boolean;
  /** Agents get the tools of the built-in browser. */
  agentBrowser: boolean;
  /** Links to the user's own computer open in the built-in browser. */
  localLinks: boolean;
  /** The list of conversations is also searched by what was said in them. */
  searchTexts: boolean;
  /** Program for files outside of the app; empty: the app finds one. */
  editor: string;
  /** Notifications of Windows while the window has no focus. */
  notifyAttention: boolean;
  notifyDone: boolean;
  /** Sounds for a tab that is not in front of the user. */
  soundAsk: SoundChoice;
  soundDone: SoundChoice;
  /** In percent. */
  soundVolume: number;
  /** A sign with a number on the icon in the taskbar. */
  taskbarBadge: boolean;
  /** The button in the taskbar flashes when an agent asks. */
  taskbarFlash: boolean;
  /** How often the app asks by itself whether there is a newer version. */
  updateCheck: UpdatePeriod;
}

export interface AppState {
  /** The app is at work. Still set at the next start if it has ended by a failure. */
  open: boolean;
  /** In the order of the sidebar, see `arranged`. */
  projects: Project[];
  /** In the order of the sidebar. */
  groups: ProjectGroup[];
  accounts: Account[];
  tabs: Tab[];
  activeProjectId: string | null;
  /** Active tab per project. */
  activeTabs: Record<string, string>;
  settings: Settings;
  window: { width: number; height: number; maximized: boolean };
  limits: Record<string, Limits>;
  /** Where profiles have been looked for without a request: agent and environment, as `claude win`. */
  searched: string[];
  /** Systems the user does not want to look for conversations in. */
  skippedSystems: EnvId[];
  /** Where the last project was created, for every environment. */
  newPlaces: Partial<Record<EnvId, string>>;
  /** Conversations whose tabs are closed, the newest first. */
  pastUses: PastUse[];
  /** Of chats with several agents. */
  chains: Chain[];
}

export interface ShellInfo {
  id: string;
  name: string;
  env: EnvId;
}

export interface FileEntry {
  name: string;
  path: string;
  dir: boolean;
  ignored?: boolean;
}

export interface GitFileChange {
  path: string;
  /** One-letter status as git prints it: M, A, D, R, ?… */
  status: string;
  /** The name before a file was renamed. */
  oldPath?: string;
  /** A repository inside of this one, which git lists as a whole. */
  dir?: true;
}

export interface GitDiff {
  text: string;
  /** The changes are too long, and their end is left out. */
  cut: boolean;
  /** Number of new files that are left out for the same reason. */
  hidden: number;
  /** New files that could not be read, for example because another program holds them. */
  unread?: string[];
}

export interface GitStatus {
  isRepo: boolean;
  branch: string | null;
  /** Commits that the branch it follows does not have, and the other way round. */
  ahead?: number;
  behind?: number;
  changes: GitFileChange[];
  /** Changed since the last commit; git does not count the lines of new files it does not know yet. */
  lines?: { added: number; removed: number };
  /** Those of the files in the tabs of the project that git ignores. */
  ignored?: string[];
}

export interface GitCommit {
  hash: string;
  author: string;
  date: number;
  subject: string;
}

export interface ConversationInfo {
  sessionId: string;
  /** Empty if the conversation has none. */
  title: string;
  updatedAt: number;
}

export type ChatStatus = "starting" | "idle" | "working" | "attention" | "closed" | "error";

export interface ChatModel {
  id: string;
  name: string;
  description?: string;
  efforts?: string[];
  /** What the agent takes if nobody chooses. */
  isDefault?: boolean;
  defaultEffort?: string;
}

/** What an agent does beside its answer: a subagent, or a command it does not wait for. */
export interface BackgroundWork {
  id: string;
  kind: "agent" | "command" | "other";
  /** What it was told to do, or the command. */
  text: string;
  /** Unix milliseconds. */
  since: number;
  /** Name of its last action. */
  tool?: string;
  /** What it tells about its work itself. */
  note?: string;
  tokens?: number;
}

export interface ChatInfo {
  tabId: string;
  status: ChatStatus;
  sessionId?: string;
  model?: string;
  models: ChatModel[];
  /** The agent leaves no choice; without this they are only not known yet. */
  hasNoModels?: boolean;
  effort?: string;
  /** Those there are now, from an agent that does not tell them of each model. */
  efforts?: string[];
  /** Empty until the agent tells which one its settings give. */
  permissionMode: string;
  /** How much the agent may do without a question; the window has the names. */
  modes: string[];
  /** Their names, if the agent tells them. */
  modeNames?: Record<string, string>;
  /** The mode that the settings of Codex come to, if it is one of them. */
  usualMode?: string;
  commands: { name: string; description?: string }[];
  /** 0–100 */
  contextPercent?: number;
  background?: BackgroundWork[];
  /** Something was said before the messages that are shown. */
  hasEarlier?: boolean;
}

export interface ReportLimit extends LimitWindow {
  kind: "fiveHours" | "week" | "extra";
  /** Of a limit for one model only. */
  model?: string;
}

export interface ModelUse {
  /** Without a name it is what all models have used together. */
  name?: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite?: number;
  costUsd?: number;
}

/** What an agent tells about its account and its session, for the panel of `/status` and `/usage`. */
export interface ChatReport {
  version?: string;
  email?: string;
  organization?: string;
  plan?: string;
  limits: ReportLimit[];
  session?: { costUsd: number; answerMs: number; wholeMs: number; linesAdded: number; linesRemoved: number };
  models: ModelUse[];
  servers: { name: string; status: string }[];
  /** Why some of it is missing. */
  problems: string[];
}

/** What `/btw` asks beside the conversation, with the questions before it: the agent does not keep them. */
export interface SideQuestion {
  question: string;
  history: { question: string; answer: string }[];
}

export interface SideAnswer {
  text: string;
  /** The agent has stopped before the end of it. */
  unfinished?: boolean;
}

export type PermissionAnswer =
  | { kind: "allow" }
  | { kind: "always" }
  | { kind: "deny"; message?: string }
  | { kind: "answers"; answers: Record<string, string> };
