import type { OwnAgent, ProviderId } from "./agents";
import type { SoundChoice } from "./alerts";
import type { Arrangement } from "./arrangement";
import type { ChatLook } from "./chat-look";
import type { Machine } from "./machines";
import type { UpdatePeriod } from "./updates";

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

/** The choice for the new chats of an agent. */
export interface NewChat {
  permissionMode?: string;
  model?: string;
  effort?: string;
}

export interface Settings extends ChatLook {
  /** From `CHAT_WIDTHS`. */
  chatWidth: number;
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
  /** The changed files with their folders, or one under the other. */
  changesLook: "tree" | "list";
  leftWidth: number;
  rightWidth: number;
  leftHidden: boolean;
  /** The panel with the projects shows only their icons, until the pointer comes. */
  leftNarrow: boolean;
  rightHidden: boolean;
  /** The line under the central area. */
  statusBar: boolean;
  /** Below the icon of a project, as soon as a limit is half used. */
  usageOnIcons: boolean;
  /** Where the bars of limits and context are shown. For the open tab `chatLimits` tells the place. */
  usageInProjects: boolean;
  usageInTabs: boolean;
  usageInChat: boolean;
  hiddenDistros: string[];
  /** Agents the app does not offer. */
  agentsOff: string[];
  ownAgents: OwnAgent[];
  /** Servers with a core of their own, reached over SSH. */
  machines: Machine[];
  /** The cores there end together with the app; otherwise their agents finish their work. */
  machinesStop: boolean;
  /** Shells that can take their commands from a field of the app, as in Warp. */
  commandField: boolean;
  /** Ask before a chat or a terminal is closed; `busy`: only while an agent or a command works in it. */
  confirmClose: "always" | "busy" | "never";
  copyOnSelect: boolean;
  sendWith: "enter" | "ctrlEnter";
  /** A message during the work waits for the end of the answer, or goes into it if the agent can take it. */
  duringWork: "queue" | "answer";
  /** Scroll to the newest lines of an answer while the user is at its end. */
  followAnswer: boolean;
  foldActions: boolean;
  /** Without it the chat leaves out the thoughts of the agent; what it tells the user between its actions stays. */
  thoughts: boolean;
  /** Edits and thoughts of the agent are open without a click. */
  openEdits: boolean;
  showThoughts: boolean;
  /** Ask before several lines go into a shell that would run them at once. */
  pasteWarning: boolean;
  /** What new chats begin with; what is missing the settings of the agent say. */
  newChats: Partial<Record<ProviderId, NewChat>>;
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
  /** Agents in chats get the tools to show pictures and pages there, and the pages run. */
  agentShows: boolean;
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
