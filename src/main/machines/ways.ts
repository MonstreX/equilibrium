import type { CoreHandlers } from "../ipc/dispatch";

export type CoreMethod = keyof CoreHandlers;

/** How the computer is found that a call is for; without any it is this one. */
export type Way =
  /** By the project in the first argument. */
  | "project"
  /** By the tab in the first argument. */
  | "tab"
  /** By the environment in the first argument. */
  | "env"
  /** By the environment in the second argument. */
  | "envAfter"
  /** By `env` in the first argument; the group of the project is only known here. */
  | "input"
  /** By `projectId` or `env` in the first argument. */
  | "where"
  /** By `env` of the conversation in the first argument. */
  | "session"
  /** By `env` in the second argument of `lookInto`; the others name the same look. */
  | "look"
  /** By `env` of the conversation in the first argument of `handOver`; `stopHandOver` names the same conversation. */
  | "handOver"
  /** By the list the account of the first argument is in. */
  | "account"
  /** By who has asked. */
  | "request"
  /** Every computer has its part of the answer. */
  | "all"
  /** Only this computer. */
  | "own";

/** A call without a way does not compile (ADR-0015). */
export const WAYS: Record<CoreMethod, Way> = {
  getState: "all",
  getTabStates: "all",
  updateSettings: "own",
  listShells: "all",
  listEnvs: "all",
  listEnvDirs: "env",

  addProject: "input",
  createProject: "input",
  updateProject: "project",
  removeProject: "project",
  placeProjects: "own",
  addGroup: "own",
  updateGroup: "own",
  removeGroup: "own",
  reorderGroups: "own",
  setProjectInactive: "project",
  setActiveProject: "own",

  openTerminal: "project",
  openCommand: "project",
  openChat: "project",
  openBrowser: "project",
  openFile: "project",
  openDiff: "project",
  closeTab: "tab",
  splitPane: "tab",
  closePane: "tab",
  setActivePane: "tab",
  resizePanes: "tab",
  setActiveTab: "project",
  reorderTabs: "project",
  renameTab: "tab",

  termAttach: "tab",
  termAck: "tab",
  termWrite: "tab",
  termResize: "tab",
  termSubmit: "tab",
  termTake: "tab",
  termComplete: "tab",
  termHistory: "tab",
  termPress: "tab",
  termRestart: "tab",
  termStop: "tab",
  termRun: "tab",
  saveImage: "tab",
  translatePaths: "tab",

  chatOpen: "tab",
  chatEarlier: "tab",
  chatPicture: "tab",
  openPage: "tab",
  readPage: "tab",
  chatSend: "tab",
  chatDraft: "tab",
  chatShelf: "tab",
  chatCloseTasks: "tab",
  chatInterrupt: "tab",
  chatStopWork: "tab",
  chatSendNow: "tab",
  chatTakeBack: "tab",
  chatAnswer: "tab",
  chatConfigure: "tab",
  chatRestart: "tab",
  chatSwitch: "tab",
  chatStay: "tab",
  chatReport: "tab",
  chatAside: "tab",
  chatAsideStop: "tab",
  chatToTerminal: "tab",
  terminalToChat: "tab",

  listSystems: "own",
  skipSystem: "own",
  keptSessions: "env",
  listSessions: "where",
  stopListing: "env",
  readTexts: "where",
  findTexts: "envAfter",
  textsSize: "all",
  clearTexts: "all",
  goneFolders: "env",
  renameSession: "session",
  archiveSession: "session",
  checkSession: "session",
  deleteSession: "session",
  lookInto: "look",
  lookEarlier: "look",
  lookPicture: "look",
  lookAway: "look",
  handOver: "handOver",
  stopHandOver: "handOver",

  discoverAccounts: "all",
  addAccount: "input",
  updateAccount: "account",
  removeAccount: "account",
  openLogin: "env",
  loginFor: "project",
  checkLogin: "tab",
  changeLogin: "tab",
  forgetNext: "tab",
  checkAgent: "env",
  agentVersion: "env",
  refreshLimits: "account",
  switchAccount: "project",
  shareAccount: "project",

  listDir: "project",
  readFile: "project",
  saveFile: "tab",
  fileDraft: "tab",
  readDraft: "tab",
  searchFiles: "project",
  existingFiles: "tab",
  projectPathsFor: "tab",
  openInEditor: "project",

  gitStatus: "project",
  gitBranches: "project",
  gitCheckout: "project",
  gitNewBranch: "project",
  gitStage: "project",
  gitLastCommit: "project",
  gitCommit: "project",
  gitFetch: "project",
  gitPull: "project",
  gitToPush: "project",
  gitPush: "project",
  gitStop: "project",
  gitHistory: "project",
  gitCommitDetails: "project",
  gitDiff: "project",

  browserAgents: "all",
  browserTake: "tab",
  answerSite: "request",
};

const THERE = [
  "listEnvDirs",
  "addProject",
  "createProject",
  "updateProject",
  "removeProject",
  "setProjectInactive",
  "openTerminal",
  "openCommand",
  "openFile",
  "openDiff",
  "openBrowser",
  "closeTab",
  "splitPane",
  "closePane",
  "setActivePane",
  "resizePanes",
  "setActiveTab",
  "reorderTabs",
  "renameTab",
  "termAttach",
  "termAck",
  "termWrite",
  "termResize",
  "termSubmit",
  "termTake",
  "termComplete",
  "termHistory",
  "termPress",
  "termRestart",
  "termStop",
  "termRun",
  "saveImage",
  "openChat",
  "chatOpen",
  "chatEarlier",
  "chatPicture",
  "openPage",
  "readPage",
  "chatSend",
  "chatDraft",
  "chatShelf",
  "chatCloseTasks",
  "chatInterrupt",
  "chatStopWork",
  "chatSendNow",
  "chatTakeBack",
  "chatAnswer",
  "chatConfigure",
  "chatRestart",
  "chatSwitch",
  "chatStay",
  "chatReport",
  "chatAside",
  "chatAsideStop",
  "chatToTerminal",
  "terminalToChat",
  "keptSessions",
  "listSessions",
  "stopListing",
  "readTexts",
  "findTexts",
  "goneFolders",
  "renameSession",
  "archiveSession",
  "checkSession",
  "deleteSession",
  "lookInto",
  "lookEarlier",
  "lookPicture",
  "lookAway",
  "handOver",
  "stopHandOver",
  "addAccount",
  "updateAccount",
  "removeAccount",
  "openLogin",
  "loginFor",
  "checkLogin",
  "changeLogin",
  "forgetNext",
  "checkAgent",
  "agentVersion",
  "refreshLimits",
  "switchAccount",
  "shareAccount",
  "listDir",
  "readFile",
  "saveFile",
  "fileDraft",
  "readDraft",
  "searchFiles",
  "existingFiles",
  "projectPathsFor",
  "gitStatus",
  "gitBranches",
  "gitCheckout",
  "gitNewBranch",
  "gitStage",
  "gitLastCommit",
  "gitCommit",
  "gitFetch",
  "gitPull",
  "gitToPush",
  "gitPush",
  "gitStop",
  "gitHistory",
  "gitCommitDetails",
  "gitDiff",
  "browserTake",
] as const satisfies readonly CoreMethod[];
export type ThereMethod = (typeof THERE)[number];

/** What works on a server so far. Everything else is refused there with a word that says so, and never done here instead. */
export const ON_SERVER: ReadonlySet<CoreMethod> = new Set<CoreMethod>(THERE);
export const worksThere = (method: CoreMethod): method is ThereMethod => ON_SERVER.has(method);

/** They need a program or a file of this computer, so they will never work there. */
export const NEVER_ON_SERVER: ReadonlySet<CoreMethod> = new Set<CoreMethod>(["openInEditor", "translatePaths"]);

/** Without a connection nobody misses them: they end something, or the page says the same anew with the next one. */
export const QUIET: ReadonlySet<CoreMethod> = new Set<CoreMethod>([
  "stopListing",
  "lookAway",
  "stopHandOver",
  "termAck",
  "termResize",
  "setActivePane",
]);

/** A core shows the project of these. It is the one of this computer that knows which project is in front. */
export const SHOWING: ReadonlySet<CoreMethod> = new Set<CoreMethod>([
  "openTerminal",
  "openCommand",
  "openChat",
  "openBrowser",
  "openFile",
  "openDiff",
  "loginFor",
  "setActiveTab",
]);
