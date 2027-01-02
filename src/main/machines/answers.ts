import type { Api } from "@shared/api";
import type { GitPullSent, GitPullWay, GitToPull } from "@shared/pull-request";
import type { FileEntry, GitCommit, GitFileChange, TerminalTab } from "@shared/types";
import { z } from "zod";
import { account, agentAnswers } from "./agents";
import { moment } from "./forms";
import { accountHere, envHere, terminalHere } from "./names";
import { pastAnswers, sessionsHere, type Teller } from "./past";
import { tab } from "./told";
import type { ThereMethod } from "./ways";

/**
 * What a server may answer to a call. The page draws it as it comes, and something of another form would take the whole
 * window with it, also the projects of this computer.
 */

type Answer<K extends keyof Api> = Awaited<ReturnType<Api[K]>>;
/** A new project is read with the others, see `told.ts`. */
type Checked = Exclude<ThereMethod, "addProject" | "createProject">;

/** Nobody waits for a value, so whatever comes is left out. */
const nothing = z.unknown().transform((): void => undefined);
const texts = z.array(z.string());
// Never an address: the page would ask it for the picture.
const dataUrl = z.string().startsWith("data:image/");
const picture = dataUrl.nullable();
/** More than an agent may show. */
const LARGEST_PAGE = 1_000_000;

const entry = z.object({
  name: z.string(),
  path: z.string(),
  dir: z.boolean(),
  ignored: z.boolean().optional(),
}) satisfies z.ZodType<FileEntry>;

const content = z.object({
  kind: z.enum(["text", "image", "binary", "too-large"]),
  text: z.string().optional(),
  dataUrl: dataUrl.optional(),
  size: z.number(),
  version: z.string().optional(),
  editable: z.boolean().optional(),
}) satisfies z.ZodType<Answer<"readFile">>;

const difference = z.object({
  ...{ text: z.string(), cut: z.boolean(), hidden: z.number(), unread: texts.optional() },
}) satisfies z.ZodType<Answer<"gitDiff">>;

const change = z.object({
  path: z.string(),
  status: z.string(),
  oldPath: z.string().optional(),
  dir: z.literal(true).optional(),
  staged: z.enum(["part", "all"]).optional(),
  lines: z.object({ added: z.number(), removed: z.number() }).optional(),
}) satisfies z.ZodType<GitFileChange>;

const pulled = z.object({
  ...{ total: z.number(), files: z.array(change) },
  commits: z.array(
    z.object({
      ...{ hash: z.string(), author: z.string(), date: z.number(), subject: z.string() },
      isLocal: z.literal(true).optional(),
    }),
  ),
});

const toPull = z.object({
  ...{ remote: z.string(), branch: z.string(), hash: z.string(), sent: z.string().optional() },
  ...{ unsent: z.number(), behind: z.number(), bases: texts, base: z.string(), baseHash: z.string() },
  ...{ isMain: z.literal(true).optional(), uncommitted: texts },
  ...pulled.shape,
  onServer: pulled.optional(),
}) satisfies z.ZodType<GitToPull>;

const pullWay = z.object({
  kind: z.enum(["gh", "page", "server"]),
  why: z.string().optional(),
  open: z.object({ number: z.number(), title: z.string(), url: z.string() }).optional(),
}) satisfies z.ZodType<GitPullWay>;

const pullSent = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("moved") }),
  z.object({ kind: z.literal("pushed") }),
  z.object({ kind: z.literal("created"), url: z.string() }),
  z.object({ kind: z.literal("page"), url: z.string(), hasText: z.boolean() }),
]) satisfies z.ZodType<GitPullSent>;

const status = z.object({
  isRepo: z.boolean(),
  branch: z.string().nullable(),
  merging: z.literal(true).optional(),
  upstream: z.string().optional(),
  ahead: z.number().optional(),
  behind: z.number().optional(),
  changes: z.array(change),
  stagedOutside: z.number().optional(),
  lines: z.object({ added: z.number(), removed: z.number() }).optional(),
  ignored: texts.optional(),
}) satisfies z.ZodType<Answer<"gitStatus">>;

const commit = z.object({
  hash: z.string(),
  author: z.string(),
  date: moment,
  subject: z.string(),
}) satisfies z.ZodType<GitCommit>;

/** A call that is allowed on a server without a form for its answer does not compile. */
export const ANSWERS: { [K in Checked]: z.ZodType<Answer<K>> } = {
  listEnvDirs: z.object({ path: z.string(), dirs: texts }),
  updateProject: nothing,
  removeProject: nothing,
  setProjectInactive: nothing,

  openTerminal: tab,
  openCommand: tab,
  openFile: tab,
  openDiff: tab,
  openBrowser: tab,
  browserTake: nothing,
  closeTab: nothing,
  splitPane: tab,
  closePane: nothing,
  setActivePane: nothing,
  resizePanes: nothing,
  setActiveTab: nothing,
  reorderTabs: nothing,
  renameTab: nothing,

  termAttach: z.object({ data: z.string(), end: z.number(), running: z.boolean(), replay: z.boolean() }),
  termAck: nothing,
  termWrite: nothing,
  termResize: nothing,
  termSubmit: nothing,
  termTake: z.string().nullable(),
  termComplete: z.object({ from: z.number(), length: z.number(), names: texts }).nullable(),
  termHistory: texts.nullable(),
  termPress: nothing,
  termRestart: nothing,
  termStop: nothing,
  termRun: nothing,
  saveImage: z.string(),

  openChat: tab,
  chatOpen: agentAnswers.chat,
  chatEarlier: agentAnswers.earlier,
  chatPicture: picture,
  openPage: tab,
  readPage: z.string().max(LARGEST_PAGE).nullable(),
  chatSend: nothing,
  chatDraft: nothing,
  chatShelf: nothing,
  chatCloseTasks: nothing,
  chatInterrupt: nothing,
  chatStopWork: nothing,
  chatSendNow: nothing,
  chatTakeBack: nothing,
  chatAnswer: nothing,
  chatConfigure: nothing,
  chatRestart: nothing,
  chatSwitch: agentAnswers.switched,
  chatStay: nothing,
  chatReport: agentAnswers.report,
  chatAside: agentAnswers.aside,
  chatAsideStop: nothing,
  chatDescribe: z.string(),
  chatDescribeStop: nothing,
  chatToTerminal: tab,
  terminalToChat: tab,

  keptSessions: pastAnswers.kept,
  listSessions: pastAnswers.found,
  stopListing: nothing,
  readTexts: pastAnswers.progress,
  findTexts: pastAnswers.matches,
  goneFolders: texts,
  renameSession: nothing,
  archiveSession: nothing,
  checkSession: nothing,
  deleteSession: pastAnswers.left,
  lookInto: pastAnswers.look,
  lookEarlier: pastAnswers.look,
  lookPicture: picture,
  lookAway: nothing,
  handOver: tab,
  stopHandOver: nothing,

  addAccount: account,
  updateAccount: nothing,
  removeAccount: nothing,
  openLogin: tab,
  loginFor: tab,
  checkLogin: agentAnswers.login,
  changeLogin: nothing,
  forgetNext: nothing,
  checkAgent: agentAnswers.check,
  agentVersion: agentAnswers.version,
  refreshLimits: nothing,
  switchAccount: agentAnswers.switched,
  shareAccount: agentAnswers.switched,

  listDir: z.array(entry),
  readFile: content,
  saveFile: z.discriminatedUnion("status", [
    z.object({ status: z.literal("saved"), version: z.string() }),
    z.object({ status: z.literal("changed") }),
  ]),
  fileDraft: nothing,
  readDraft: z.object({ text: z.string(), version: z.string() }).nullable(),
  searchFiles: texts,
  existingFiles: z.array(z.string().nullable()),
  projectPathsFor: texts,

  gitStatus: status,
  gitBranches: z.object({
    branches: z.array(
      z.object({
        ...{ name: z.string(), hash: z.string() },
        ...{ remote: z.string().optional(), current: z.literal(true).optional() },
      }),
    ),
    remotes: texts,
    hasStash: z.literal(true).optional(),
  }),
  gitCheckout: nothing,
  gitNewBranch: nothing,
  gitStage: nothing,
  gitLastCommit: z
    .object({ hash: z.string(), message: z.string(), isOnServer: z.boolean(), parents: z.number() })
    .nullable(),
  gitCommit: nothing,
  gitUndoCommit: nothing,
  gitMerge: z.enum(["merged", "nothing", "conflicts"]),
  gitAbortMerge: nothing,
  gitStash: z.boolean(),
  gitStashPop: nothing,
  gitFetch: nothing,
  gitPull: z.number(),
  gitToPush: z.object({
    ...{ remote: z.string(), branch: z.string(), hash: z.string(), commits: z.array(commit) },
    ...{ total: z.number(), isNew: z.boolean(), behind: z.number(), sent: z.string().optional() },
  }),
  gitPush: nothing,
  gitToPull: toPull,
  gitPullDiff: difference,
  gitPullWay: pullWay,
  gitSendPull: pullSent,
  gitStop: nothing,
  gitHistory: z.object({
    commits: z.array(
      commit.extend({
        parents: texts,
        refs: z.array(
          z.object({
            kind: z.enum(["branch", "remote", "tag", "head"]),
            name: z.string(),
            isCurrent: z.literal(true).optional(),
          }),
        ),
        isLocal: z.literal(true).optional(),
      }),
    ),
    hasMore: z.boolean(),
  }),
  gitCommitDetails: commit.omit({ subject: true }).extend({
    ...{ mail: z.string(), message: z.string(), files: z.array(change) },
  }),
  gitDiff: difference,
};

/** How the names of this computer come into an answer that has some. */
const HERE: { [K in Checked]?: (value: Answer<K>, teller: Teller) => Answer<K> } = {
  addAccount: (value, { machineId }) => accountHere(machineId, value),
  keptSessions: (lists, teller) =>
    lists.map((one) => ({
      ...one,
      env: envHere(teller.machineId),
      sessions: sessionsHere(teller, one.sessions),
    })),
  listSessions: (found, teller) => ({ ...found, sessions: sessionsHere(teller, found.sessions) }),
  findTexts: (matches, { machineId }) => matches.map((one) => ({ ...one, env: envHere(machineId) })),
};

/** What has been checked, for the page. */
export function namedHere<K extends Checked>(method: K, value: Answer<K>, teller: Teller): Answer<K> {
  const name = HERE[method];
  if (name) return name(value, teller);
  const isTerminal = typeof value === "object" && value !== null && "kind" in value && value.kind === "terminal";
  return isTerminal ? (terminalHere(teller.machineId, value as TerminalTab) as Answer<K>) : value;
}
