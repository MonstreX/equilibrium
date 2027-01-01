import type { SwitchResult } from "@shared/api";
import type {
  AfterLogin,
  AgentCheck,
  ChatPart,
  LoginResult,
  SessionChoice,
  SessionWorker,
} from "@shared/session-choice";
import type {
  Account,
  AgentChoices,
  AgentTask,
  BackgroundWork,
  ChatImage,
  ChatInfo,
  ChatItem,
  ChatModel,
  ChatReport,
  ChatTab,
  Limits,
  LimitWindow,
  ModelUse,
  ReportLimit,
  SideAnswer,
} from "@shared/types";
import { z } from "zod";
import { color, id, listOf, moment, path, provider, text } from "./forms";

/** What a server may tell of its agents, their accounts and their chats. */

const sessionId = z.string().min(1).max(200);
/** As long as somebody has written it; the whole message has a limit. */
const long = z.string();
const flag = z.boolean().optional();

const work = { accountId: id.optional(), otherAccountId: id.optional(), context: z.number().optional() };
const options = { model: text.optional(), effort: text.optional(), permissionMode: text.optional() };
const worker = z.object({ provider, accountId: id.optional() }) satisfies z.ZodType<SessionWorker>;
export const choice = worker.extend({ view: z.enum(["chat", "terminal"]) }) satisfies z.ZodType<SessionChoice>;

export const part = z.object({
  ...worker.shape,
  ...options,
  sessionId: sessionId.optional(),
  mark: text.optional(),
  first: text.optional(),
  due: z.enum(["unused", "begun"]).optional(),
}) satisfies z.ZodType<ChatPart>;

const task = z.object({
  id: text,
  text: long,
  doing: long,
  status: z.enum(["pending", "in_progress", "completed"]),
  past: flag,
}) satisfies z.ZodType<AgentTask>;

/** Beside what every tab has. */
export const chatParts = {
  ...part.shape,
  ...work,
  kind: z.literal("chat"),
  last: long.optional(),
  before: z.array(part).optional(),
  switchTo: worker.optional(),
  draft: long.optional(),
  shelf: long.optional(),
  waiting: z.array(z.object({ id: text, text: long })).optional(),
  tasks: z.array(task).optional(),
  tasksClosed: flag,
} satisfies Partial<Record<keyof ChatTab, z.ZodType>>;

/** What a terminal has of an agent. */
export const agentParts = {
  ...work,
  agent: z
    .object({
      provider,
      sessionId: sessionId.optional(),
      draft: long.optional(),
      shelf: long.optional(),
      options: z.object(options).optional(),
    })
    .optional(),
  agentEnded: flag,
  login: flag,
  next: (choice.extend({ tabId: id.optional(), byBrowser: flag }) satisfies z.ZodType<AfterLogin>).optional(),
  running: z.object({ sessionId, cwd: path, provider: provider.optional() }).optional(),
};

export const account = z.object({
  id,
  provider,
  env: z.literal("linux"),
  name: text,
  dir: path.nullable(),
  renamed: flag,
  letters: z.string().max(20).optional(),
  color: color.optional(),
}) satisfies z.ZodType<Account>;

const limitWindow = z.object({
  usedPercent: z.number(),
  resetsAt: moment.nullable(),
  minutes: z.number().positive().optional(),
}) satisfies z.ZodType<LimitWindow>;
export const limits = z.object({
  accountId: id,
  fiveHour: limitWindow.optional(),
  weekly: limitWindow.optional(),
  updatedAt: moment,
}) satisfies z.ZodType<Limits>;

const images = z.array(
  z.object({ mediaType: z.enum(["image/png", "image/jpeg", "image/gif", "image/webp"]), base64: z.string() }),
) satisfies z.ZodType<ChatImage[]>;
const question = z.object({
  question: long,
  // An agent may leave these out, and the page can do without them.
  header: long.default(""),
  multiSelect: z.boolean().default(false),
  secret: flag,
  options: z.array(z.object({ label: long, description: long.default("") })),
});
const item = { id: z.string().min(1).max(1000), at: moment.optional() };
const input = z.record(z.string(), z.unknown());
const said = { ...item, text: long, streaming: flag };

const chatItem = z.discriminatedUnion("type", [
  z.object({
    ...item,
    type: z.literal("user"),
    text: long,
    images: images.optional(),
    queued: flag,
    joins: flag,
    handed: long.optional(),
    mark: text.optional(),
  }),
  z.object({ ...said, type: z.literal("text") }),
  z.object({ ...said, type: z.literal("thinking") }),
  z.object({
    ...item,
    type: z.literal("tool"),
    name: long,
    input,
    status: z.enum(["running", "done", "error"]),
    result: long.optional(),
    pictures: z.int().min(1).max(1000).optional(),
    parentId: text.optional(),
  }),
  z.object({
    ...item,
    type: z.literal("permission"),
    tool: long,
    input,
    reason: long.optional(),
    always: long.optional(),
    onlyAlways: flag,
    answer: z.enum(["allowed", "always", "denied"]).optional(),
  }),
  z.object({
    ...item,
    type: z.literal("question"),
    questions: z.array(question),
    answers: z.record(z.string(), long).optional(),
  }),
  z.object({ ...item, type: z.literal("limit"), resetsAt: moment.nullable() }),
  z.object({ ...item, type: z.literal("agent"), provider, account: text.optional() }),
  z.object({ ...item, type: z.literal("account"), from: text, to: text, at: moment }),
  z.object({
    ...item,
    type: z.literal("notice"),
    level: z.enum(["info", "error"]),
    text: long,
    needs: z.enum(["login", "install"]).optional(),
  }),
]) satisfies z.ZodType<ChatItem>;

const model = z.object({
  id: text,
  name: text,
  description: long.optional(),
  efforts: z.array(text).optional(),
  isDefault: flag,
  defaultEffort: text.optional(),
}) satisfies z.ZodType<ChatModel>;
export const agentChoices = z.object({
  models: z.array(model),
  efforts: z.array(text).optional(),
  modes: z.array(text),
  modeNames: z.record(z.string(), text).optional(),
}) satisfies z.ZodType<AgentChoices>;
const background = z.object({
  id: text,
  kind: z.enum(["agent", "command", "other"]),
  text: long,
  since: moment,
  tool: long.optional(),
  note: long.optional(),
  tokens: z.number().optional(),
}) satisfies z.ZodType<BackgroundWork>;
const chatInfo = z.object({
  ...agentChoices.shape,
  tabId: id,
  status: z.enum(["starting", "idle", "working", "attention", "closed", "error"]),
  sessionId: sessionId.optional(),
  model: text.optional(),
  hasNoModels: flag,
  effort: text.optional(),
  permissionMode: text,
  usualMode: text.optional(),
  commands: z.array(z.object({ name: text, description: long.optional() })),
  contextPercent: z.number().optional(),
  background: z.array(background).optional(),
  hasEarlier: flag,
}) satisfies z.ZodType<ChatInfo>;

const items = listOf(chatItem);

/** They go on to the page if the tab is one of the server. */
export const chatEvents = {
  chatInfo,
  chatItem: z.object({ tabId: id, item: chatItem }),
  chatReset: z.object({ tabId: id, items, hasEarlier: z.boolean() }),
  chatReturned: z.object({ tabId: id, text: long, images }),
};

const reportLimit = z.object({
  ...limitWindow.shape,
  kind: z.enum(["fiveHours", "week", "extra"]),
  model: text.optional(),
}) satisfies z.ZodType<ReportLimit>;
const modelUse = z.object({
  name: text.optional(),
  input: z.number(),
  output: z.number(),
  cacheRead: z.number(),
  cacheWrite: z.number().optional(),
  costUsd: z.number().optional(),
}) satisfies z.ZodType<ModelUse>;
const report = z.object({
  version: text.optional(),
  email: text.optional(),
  organization: text.optional(),
  plan: text.optional(),
  limits: z.array(reportLimit),
  session: z
    .object({
      costUsd: z.number(),
      answerMs: z.number(),
      wholeMs: z.number(),
      linesAdded: z.number(),
      linesRemoved: z.number(),
    })
    .optional(),
  models: z.array(modelUse),
  servers: z.array(z.object({ name: text, status: text })),
  problems: z.array(long),
}) satisfies z.ZodType<ChatReport>;

const check = z.object({
  state: z.enum(["ready", "loggedOut", "missing", "asleep", "failed"]),
  reason: long.optional(),
  email: text.optional(),
  plan: text.optional(),
}) satisfies z.ZodType<AgentCheck>;

/** What a search for accounts has found there. It knows no systems beside its own that it could have left out. */
export const search = z.object({ found: z.number() });

/** Answers to calls. */
export const agentAnswers = {
  chat: z.object({ info: chatInfo, items }),
  earlier: z.object({ items, hasEarlier: z.boolean() }),
  report: report.nullable(),
  aside: z.object({ text: long, unfinished: flag }) satisfies z.ZodType<SideAnswer>,
  switched: z.discriminatedUnion("status", [
    z.object({ status: z.literal("ok") }),
    z.object({ status: z.literal("busy") }),
    z.object({ status: z.literal("merge"), files: z.number(), links: z.array(long), backupDir: path }),
  ]) satisfies z.ZodType<SwitchResult>,
  check,
  login: check.extend({ accountId: id.optional(), isOver: flag }) satisfies z.ZodType<LoginResult>,
  version: text.nullable(),
};
