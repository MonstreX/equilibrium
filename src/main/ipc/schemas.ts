import { aboutAgent, isAgent, type ProviderId } from "@shared/agents";
import { RECORDED, SOUNDS } from "@shared/alerts";
import type { Api } from "@shared/api";
import { ARRANGEMENTS } from "@shared/arrangement";
import { CHAT_LOOK, CHAT_WIDTHS } from "@shared/chat-look";
import { isWindows } from "@shared/env";
import { GROUP_ICONS } from "@shared/groups";
import { LOGINS, targetOf } from "@shared/machines";
import { isFolderName } from "@shared/new-project";
import type { PictureAsk } from "@shared/pictures";
import { SIZES } from "@shared/sections";
import { LONGEST_QUERY } from "@shared/sessions";
import type { EnvId } from "@shared/types";
import { UPDATE_PERIODS } from "@shared/updates";
import { z } from "zod";
import { host } from "../env/host";
import { gitSchemas, hash } from "./schemas-git";

const id = z.string().min(1).max(100);
const text = z.string().max(200);
const path = z.string().min(1).max(4096);
const env = z.custom<EnvId>(
  (value) => value === host.env || (typeof value === "string" && /^wsl:[\w.-]+$/.test(value)),
);
/** A script would need a shell that takes the name of the file apart; Linux tells a program by its rights. */
export const programOn = (env: EnvId): RegExp => (isWindows(env) ? /^$|^[a-z]:\\.+\.exe$/i : /^$|^\/./);
const commit = hash.nullable();
const line = z.string().max(1_000_000);
const address = z.string().max(8192);
const side = z.int().min(0).max(20_000);
/** In a page, which may have any zoom. */
const point = z.number().min(0).max(100_000);
const distance = z.number().min(-100_000).max(100_000);
const fileText = z.string().max(4_000_000);
const version = z.string().regex(/^[0-9a-f]{64}$/);
const cols = z.int().min(2).max(2000);
const rows = z.int().min(1).max(2000);
const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const provider = z.custom<ProviderId>((id) => typeof id === "string" && isAgent(id));
const words = z.string().trim().min(1).max(2000);
const ownAgent = z.object({
  id: z.templateLiteral(["own:", z.uuid()]),
  name: z.string().trim().min(1).max(60),
  command: words,
  inTerminal: words.optional(),
});
/** The name of one folder, never a way out of the folder it is in. */
const place = z
  .string()
  .max(255)
  .regex(/^(?!\.\.?$)[^/\\:]+$/);
/** The agent decides which file it is; of its path only `place` comes from the window. */
/** Agents of the Agent Client Protocol choose the form of it. */
const sessionId = z.string().regex(/^\w[\w.:@-]{0,199}$/);
/** The app looks for files with the numbers of the agents that keep them in a profile. */
const isNumberOf = (one: { provider?: ProviderId; sessionId?: string }) => {
  const isFree = one.sessionId === undefined || (one.provider !== undefined && !aboutAgent(one.provider).profile);
  return isFree || z.uuid().safeParse(one.sessionId).success;
};
const session = z.strictObject({ env, provider, sessionId, place: place.optional() }).refine(isNumberOf);
/** Empty if it is not known. */
const folder = z.string().max(4096);
const accountName = z.string().trim().min(1).max(60);
/** One or two, as the user sees them. */
const letters = z
  .string()
  .trim()
  .max(20)
  .refine((text) => [...text].length <= 2);
const switchOptions = z.strictObject({
  stop: z.boolean().optional(),
  merge: z.boolean().optional(),
  tabId: id.optional(),
});
const switchHow = switchOptions.omit({ tabId: true }).extend({ later: z.boolean().optional() });
const worker = z.strictObject({ provider, accountId: id.optional() });
const afterLogin = worker.extend({ view: z.enum(["chat", "terminal"]), tabId: id.optional() });
const itemId = z.string().min(1).max(1000);
const picture = z.union([
  z.strictObject({ item: itemId, index: z.int().min(0) }),
  z.strictObject({ item: itemId, path: path.min(1) }),
]) satisfies z.ZodType<PictureAsk>;
const image = z.strictObject({
  mediaType: z.enum(["image/png", "image/jpeg", "image/gif", "image/webp"]),
  base64: z.base64().max(64 * 1024 * 1024),
});

const message = z.strictObject({ text: z.string().max(1_000_000), images: z.array(image).max(20) });
const sideText = z.string().max(1_000_000);
/** The agents name their levels and modes themselves; `Chats` and the agent know which there are. */
const choice = z.string().min(1).max(200);
const chatOptions = z.strictObject({
  model: text.optional(),
  effort: choice.optional(),
  permissionMode: choice.optional(),
});
const answer = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("allow") }),
  z.strictObject({ kind: z.literal("always") }),
  z.strictObject({ kind: z.literal("deny"), message: z.string().max(10_000).optional() }),
  z.strictObject({ kind: z.literal("answers"), answers: z.record(z.string(), z.string().max(10_000)) }),
]);

const theme = z.strictObject({
  id,
  name: text,
  dark: z.boolean(),
  syntax: text,
  basedOn: id.optional(),
  colors: z.strictObject({
    background: color,
    surface: color,
    text: color,
    accent: color,
    selection: color,
    cursor: color,
    ansi: z.array(color).length(16),
  }),
});

const machine = z
  .strictObject({ id, name: text.min(1), address: path, login: z.enum(LOGINS), keyFile: path.optional() })
  .refine((one) => targetOf(one) !== null);

const sound = z.enum(["none", "windows", ...SOUNDS, ...RECORDED]);
const fontSize = z.number().min(SIZES.min).max(SIZES.max);

/** The permissions of an agent that is known before it runs are those it has. */
const newChats = z.partialRecord(provider, chatOptions).refine((all) =>
  Object.entries(all).every(([id, one]) => {
    const { modes } = aboutAgent(id as ProviderId);
    return one?.permissionMode === undefined || modes.length === 0 || modes.includes(one.permissionMode);
  }),
);

const settings = z.strictObject({
  language: z.enum(["en", "ru"]),
  theme: id,
  customThemes: z.array(theme),
  uiFont: text,
  uiFontSize: fontSize,
  monoFont: text,
  monoFontSize: fontSize,
  lineHeight: z.number().min(1).max(2),
  chatFont: text,
  chatFontSize: fontSize,
  terminalFont: text,
  terminalFontSize: fontSize,
  arrangement: z.enum(ARRANGEMENTS),
  diffColumns: z.union([z.literal(1), z.literal(2)]),
  changesLook: z.enum(["tree", "list"]),
  leftWidth: z.number().min(180).max(600),
  rightWidth: z.number().min(180).max(900),
  leftHidden: z.boolean(),
  leftNarrow: z.boolean(),
  rightHidden: z.boolean(),
  statusBar: z.boolean(),
  usageOnIcons: z.boolean(),
  usageInProjects: z.boolean(),
  usageInTabs: z.boolean(),
  usageInChat: z.boolean(),
  hiddenDistros: z.array(text),
  agentsOff: z.array(text),
  ownAgents: z.array(ownAgent).max(50),
  machines: z.array(machine).max(50),
  machinesStop: z.boolean(),
  commandField: z.boolean(),
  confirmClose: z.enum(["always", "busy", "never"]),
  copyOnSelect: z.boolean(),
  sendWith: z.enum(["enter", "ctrlEnter"]),
  duringWork: z.enum(["queue", "answer"]),
  followAnswer: z.boolean(),
  foldActions: z.boolean(),
  thoughts: z.boolean(),
  openEdits: z.boolean(),
  showThoughts: z.boolean(),
  chatMine: z.enum(CHAT_LOOK.chatMine),
  chatMineLook: z.enum(CHAT_LOOK.chatMineLook),
  chatMineColor: z.enum(CHAT_LOOK.chatMineColor),
  chatOpened: z.enum(CHAT_LOOK.chatOpened),
  chatBottom: z.enum(CHAT_LOOK.chatBottom),
  chatSigns: z.enum(CHAT_LOOK.chatSigns),
  chatLimits: z.enum(CHAT_LOOK.chatLimits),
  chatWidth: z.int().min(CHAT_WIDTHS.min).max(CHAT_WIDTHS.max),
  chatDensity: z.enum(CHAT_LOOK.chatDensity),
  chatText: z.enum(CHAT_LOOK.chatText),
  chatWaiting: z.enum(CHAT_LOOK.chatWaiting),
  chatColors: z.enum(CHAT_LOOK.chatColors),
  chatWork: z.enum(CHAT_LOOK.chatWork),
  chatLoader: z.enum(CHAT_LOOK.chatLoader),
  pasteWarning: z.boolean(),
  newChats,
  resumeSessions: z.boolean(),
  agentTasks: z.boolean(),
  searchTexts: z.boolean(),
  fileIcons: z.enum(["jetbrains", "material", "mono", "none"]),
  wrapLines: z.boolean(),
  markdownSource: z.boolean(),
  agentBrowser: z.boolean(),
  agentShows: z.boolean(),
  localLinks: z.boolean(),
  editor: z.string().max(4096).regex(programOn(host.env)),
  notifyAttention: z.boolean(),
  notifyDone: z.boolean(),
  soundAsk: sound,
  soundDone: sound,
  soundVolume: z.number().min(10).max(100),
  taskbarBadge: z.boolean(),
  taskbarFlash: z.boolean(),
  updateCheck: z.enum(UPDATE_PERIODS),
});

const command = z.strictObject({
  id,
  name: text.trim().min(1),
  // It is typed into the shell, so it has one line.
  command: z
    .string()
    .trim()
    .min(1)
    .max(10_000)
    .regex(/^\P{Cc}*$/u),
  shell: text.min(1),
  cwd: path.optional(),
});

const group = z.strictObject({
  name: z.string().trim().min(1).max(60),
  icon: z.enum(GROUP_ICONS),
  color,
  projectIds: z.array(id),
});

const newProject = z
  .strictObject({ env, place: path, name: text, git: z.boolean(), groupId: id.optional() })
  .refine((project) => isFolderName(project.env, project.name));

const projectPatch = z.strictObject({
  commands: z.array(command).max(200).optional(),
  allowedSites: z.array(z.string().min(1).max(300)).max(1000).optional(),
  name: text.min(1).optional(),
  color: color.optional(),
  /** An empty string removes the icon. */
  icon: z
    .string()
    .max(1024 * 1024)
    .regex(/^(data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=]*)?$/)
    .optional(),
});

/**
 * Arguments of every method the window may call. A method that is not listed here is refused,
 * so a method of the contract becomes available only together with its check.
 */
export const schemas = {
  ...gitSchemas,
  getState: z.tuple([]),
  getTabStates: z.tuple([]),
  updateSettings: z.tuple([settings.partial()]),
  listShells: z.tuple([]),
  listEnvs: z.tuple([]),
  pickFolder: z.tuple([]),
  listEnvDirs: z.tuple([env, z.string().max(4096)]),

  addProject: z.tuple([z.strictObject({ path, env, groupId: id.optional() })]),
  createProject: z.tuple([newProject]),
  updateProject: z.tuple([id, projectPatch]),
  removeProject: z.tuple([id]),
  placeProjects: z.tuple([id.nullable(), z.array(id)]),
  addGroup: z.tuple([group]),
  updateGroup: z.tuple([id, group.extend({ folded: z.boolean() }).partial()]),
  removeGroup: z.tuple([id]),
  reorderGroups: z.tuple([z.array(id)]),
  setProjectInactive: z.tuple([id, z.boolean()]),
  setActiveProject: z.tuple([id]),

  openTerminal: z.tuple([
    id,
    z
      .strictObject({
        ...{ shell: text.optional(), agent: provider.optional(), accountId: id.optional() },
        ...{ sessionId: sessionId.optional(), title: text.optional() },
      })
      .refine(
        ({ agent, sessionId }) => sessionId === undefined || (agent && isNumberOf({ provider: agent, sessionId })),
      ),
  ]),
  openCommand: z.tuple([id, id]),
  closeTab: z.tuple([id]),
  splitPane: z.tuple([id, z.enum(["right", "down"])]),
  closePane: z.tuple([id]),
  setActivePane: z.tuple([id]),
  resizePanes: z.tuple([id, z.array(z.enum(["first", "second"])).max(100), z.number().min(0).max(1)]),
  setActiveTab: z.tuple([id, id]),
  reorderTabs: z.tuple([id, z.array(id)]),
  renameTab: z.tuple([id, text.min(1)]),

  termAttach: z.tuple([id, z.strictObject({ cols, rows })]),
  termAck: z.tuple([id, z.int().min(0)]),
  termWrite: z.tuple([id, z.string()]),
  termResize: z.tuple([id, cols, rows]),
  termSubmit: z.tuple([id, line, z.boolean()]),
  termTake: z.tuple([id]),
  termComplete: z.tuple([id, line, z.int().min(0), z.boolean()]),
  termHistory: z.tuple([id]),
  termPress: z.tuple([id, z.enum(["cancel", "clear", "leave"])]),
  termRestart: z.tuple([id]),
  termStop: z.tuple([id]),
  termRun: z.tuple([id]),
  saveImage: z.tuple([id, image]),
  translatePaths: z.tuple([id, z.array(path).max(1000)]),

  openBrowser: z.union([z.tuple([id]), z.tuple([id, address])]),
  browserLayout: z.tuple([id, z.strictObject({ x: side, y: side, width: side, height: side }).nullable()]),
  browserNavigate: z.tuple([id, address]),
  browserAction: z.tuple([id, z.enum(["back", "forward", "reload", "devtools", "realSize"])]),
  browserState: z.tuple([id]),
  browserShot: z.tuple([id]),
  browserPick: z.tuple([id]),
  browserPickAt: z.tuple([id, point, point]),
  browserPickScroll: z.tuple([id, point, point, distance, distance]),
  browserPickTake: z.tuple([id, z.int().min(0)]),
  browserPickEnd: z.tuple([id]),
  browserAgents: z.tuple([]),
  browserTake: z.tuple([id]),
  answerSite: z.tuple([id, z.enum(["once", "always", "deny"])]),

  openChat: z.tuple([
    id,
    z
      .strictObject({
        ...{ provider: provider.optional(), sessionId: sessionId.optional() },
        ...{ title: text.optional(), accountId: id.optional(), insteadOf: id.optional() },
      })
      .refine(isNumberOf),
  ]),
  chatOpen: z.tuple([id]),
  chatEarlier: z.tuple([id]),
  chatPicture: z.tuple([id, picture]),
  openPage: z.tuple([id, itemId]),
  readPage: z.tuple([id]),
  chatSend: z.tuple([id, message]),
  chatDraft: z.tuple([id, z.string().max(1_000_000)]),
  chatShelf: z.tuple([id, z.string().max(1_000_000)]),
  chatCloseTasks: z.tuple([id]),
  chatInterrupt: z.tuple([id]),
  chatStopWork: z.tuple([id, z.string().min(1).max(200)]),
  chatSendNow: z.tuple([id, z.string().min(1).max(200)]),
  chatTakeBack: z.tuple([id, z.string().min(1).max(200)]),
  chatAnswer: z.tuple([id, z.string().min(1).max(200), answer]),
  chatConfigure: z.tuple([id, chatOptions]),
  chatRestart: z.tuple([id]),
  chatSwitch: z.union([z.tuple([id, worker]), z.tuple([id, worker, switchHow])]),
  chatStay: z.tuple([id]),
  chatReport: z.tuple([id]),
  chatAside: z.tuple([
    id,
    z.strictObject({
      question: sideText.min(1),
      history: z.array(z.strictObject({ question: sideText, answer: sideText })).max(1000),
    }),
  ]),
  chatAsideStop: z.tuple([id]),
  chatDescribe: z.tuple([
    id,
    z.discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("commit"), amends: z.boolean().optional() }),
      z.strictObject({ kind: z.literal("pull"), base: hash, hash }),
    ]),
  ]),
  chatDescribeStop: z.tuple([id]),
  chatToTerminal: z.tuple([id]),
  terminalToChat: z.tuple([id]),
  listSessions: z.tuple([
    z.union([z.strictObject({ projectId: id }), z.strictObject({ env })]),
    provider,
    z.boolean().optional(),
  ]),
  listSystems: z.tuple([]),
  // The own core only keeps the choice for a server.
  skipSystem: z.tuple([z.union([env, z.templateLiteral(["ssh:", id])]), z.boolean()]),
  keptSessions: z.tuple([env.optional()]),
  stopListing: z.tuple([env.optional()]),
  readTexts: z.tuple([
    z.union([z.strictObject({ projectId: id }), z.strictObject({ env })]),
    provider,
    z.boolean().optional(),
  ]),
  findTexts: z.tuple([z.string().max(LONGEST_QUERY), env.optional()]),
  textsSize: z.tuple([]),
  clearTexts: z.tuple([]),
  goneFolders: z.tuple([env, z.array(path).max(20_000)]),
  renameSession: z.tuple([session, z.string().trim().min(1).max(200)]),
  archiveSession: z.tuple([session, z.boolean()]),
  deleteSession: z.union([z.tuple([session]), z.tuple([session, z.array(session).max(1000)])]),
  checkSession: z.tuple([session.safeExtend({ folder })]),
  lookInto: z.tuple([z.uuid(), session.safeExtend({ folder })]),
  lookEarlier: z.tuple([z.uuid()]),
  lookPicture: z.tuple([z.uuid(), picture]),
  webPicture: z.tuple([address]),
  lookAway: z.tuple([z.uuid()]),
  handOver: z.tuple([
    session.safeExtend({ projectId: id.optional(), folder, title: text }),
    z.strictObject({ projectId: id, provider, accountId: id.optional() }),
    z.strictObject({
      focus: z.string().max(4000).optional(),
      writer: z.strictObject({ accountId: id.optional() }).optional(),
    }),
  ]),
  stopHandOver: z.tuple([sessionId]),

  openFile: z.tuple([id, path]),
  openDiff: z.union([z.tuple([id, commit]), z.tuple([id, commit, path])]),
  listDir: z.tuple([id, z.string().max(4096)]),
  readFile: z.tuple([id, path]),
  saveFile: z.tuple([id, fileText, version.nullable()]),
  fileDraft: z.tuple([id, z.strictObject({ text: fileText, version }).nullable()]),
  readDraft: z.tuple([id]),
  searchFiles: z.tuple([id, z.string().max(500)]),
  existingFiles: z.tuple([id, z.array(path).max(100)]),
  projectPathsFor: z.tuple([id, z.array(path).max(1000)]),
  openInEditor: z.tuple([id, path]),
  revealFile: z.tuple([id, path]),

  discoverAccounts: z.tuple([]),
  addAccount: z.tuple([z.strictObject({ provider, env, name: accountName })]),
  updateAccount: z.tuple([
    id,
    z.strictObject({
      name: accountName.optional(),
      letters: letters.optional(),
      color: color.or(z.literal("")).optional(),
    }),
  ]),
  removeAccount: z.tuple([id]),
  openLogin: z.tuple([env, worker]),
  loginFor: z.tuple([id, afterLogin]),
  checkLogin: z.tuple([id]),
  changeLogin: z.tuple([id, z.boolean()]),
  forgetNext: z.tuple([id]),
  checkAgent: z.union([z.tuple([env, provider]), z.tuple([env, provider, id])]),
  agentVersion: z.tuple([env, provider]),
  refreshLimits: z.union([z.tuple([z.array(id).max(100)]), z.tuple([z.array(id).max(100), z.boolean()])]),
  switchAccount: z.union([z.tuple([id, id]), z.tuple([id, id, switchOptions])]),
  shareAccount: z.union([z.tuple([id, id]), z.tuple([id, id, switchOptions.pick({ merge: true })])]),

  openLink: z.tuple([z.string().max(8192)]),
  clipboardImage: z.tuple([]),
  clipboardWrite: z.tuple([z.string()]),
  clipboardRead: z.tuple([]),
  appFacts: z.tuple([]),
  openLogs: z.tuple([]),
  updateState: z.tuple([]),
  checkUpdates: z.tuple([]),
  loadUpdate: z.tuple([]),
  cancelUpdate: z.tuple([]),
  postponeUpdate: z.tuple([]),
  restartToUpdate: z.tuple([]),
  setBadge: z.tuple([
    z
      .strictObject({
        picture: z
          .string()
          .max(64 * 1024)
          .regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/),
        words: text,
      })
      .nullable(),
  ]),
  readyToClose: z.tuple([]),

  machineStates: z.tuple([]),
  machineQuestions: z.tuple([]),
  machineHosts: z.tuple([]),
  connectMachine: z.tuple([id]),
  disconnectMachine: z.tuple([id]),
  stopMachine: z.tuple([id]),
  replaceCore: z.tuple([id]),
  answerMachine: z.tuple([id, z.string().max(10_000).nullable()]),
  pickKeyFile: z.tuple([]),
} satisfies { [K in keyof Api]?: z.ZodType<Parameters<Api[K]>> };

export type Method = keyof typeof schemas;
