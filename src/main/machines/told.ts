import { NO_PROJECT } from "@shared/accounts";
import { FIRST_AGENT } from "@shared/agents";
import type { Chain, PastUse, Recent } from "@shared/session-choice";
import { isWeb } from "@shared/sites";
import type {
  Account,
  AppState,
  BrowserTab,
  ChatTab,
  DiffTab,
  FileTab,
  Limits,
  PageTab,
  PaneLayout,
  Project,
  ShellInfo,
  TerminalTab,
} from "@shared/types";
import { z } from "zod";
import { account, agentChoices, agentParts, chatEvents, chatParts, choice, limits } from "./agents";
import { color, good, id, listOf, path, provider, text } from "./forms";
import { chains, pastUses } from "./past";

/** What a server may tell of its projects, in its own names of environments. */

const recent = listOf<Recent>(z.union([choice, z.strictObject({ shell: text }), z.strictObject({ commandId: id })]));

const project = z.object({
  // Also the name of a folder here: that with the cookies of its pages.
  id: id.regex(/^[\da-z-]+$/),
  name: text,
  path,
  env: z.literal("linux"),
  color,
  icon: z
    .string()
    .max(1024 * 1024)
    .regex(/^data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=]*$/)
    .optional(),
  provider: provider.catch(FIRST_AGENT),
  accounts: z.record(z.string(), id),
  commands: z
    .array(z.object({ id, name: text, command: z.string().max(10_000), shell: text, cwd: path.optional() }))
    .max(200),
  allowedSites: z.array(text).max(1000),
  recent: recent.optional(),
  inactive: z.boolean().optional(),
}) satisfies z.ZodType<Project>;

const layout: z.ZodType<PaneLayout> = z.lazy(() =>
  z.union([
    id,
    z.object({ side: z.enum(["right", "down"]), share: z.number().min(0).max(1), first: layout, second: layout }),
  ]),
);
/** Nobody splits a terminal as often, and `layout` itself would fail with some thousands. */
const DEEPEST = 100;
function isShallow(said: unknown): boolean {
  let level = [said];
  for (let depth = 0; depth < DEEPEST && level.length > 0; depth++) {
    level = level.flatMap((one) =>
      typeof one === "object" && one !== null ? ["first" in one && one.first, "second" in one && one.second] : [],
    );
  }
  return level.length === 0;
}
const panes = z.unknown().refine(isShallow).pipe(layout);
const base = { id, projectId: id, title: text, renamed: z.boolean().optional(), titled: z.boolean().optional() };
const terminal = z.object({
  ...base,
  ...agentParts,
  // A login from the settings is in no project.
  projectId: z.union([id, z.literal(NO_PROJECT)]),
  kind: z.literal("terminal"),
  shell: text,
  commandId: id.optional(),
  paneOf: id.optional(),
  panes: panes.optional(),
  activePane: id.optional(),
  cwd: path.optional(),
}) satisfies z.ZodType<TerminalTab>;
const file = z.object({
  ...base,
  kind: z.literal("file"),
  path,
  unsaved: z.boolean().optional(),
}) satisfies z.ZodType<FileTab>;
const diff = z.object({
  ...base,
  kind: z.literal("diff"),
  commit: z
    .string()
    .regex(/^[0-9a-f]{7,64}$/)
    .nullable(),
  file: path.optional(),
}) satisfies z.ZodType<DiffTab>;
const page = z.object({
  ...base,
  kind: z.literal("page"),
  file: z.string().regex(/^[0-9a-f]{40}$/),
}) satisfies z.ZodType<PageTab>;
const chat = z.object({ ...base, ...chatParts }) satisfies z.ZodType<ChatTab>;
const browser = z.object({
  ...base,
  kind: z.literal("browser"),
  // The page is opened here, and another scheme would reach files and programs of this computer.
  url: z
    .string()
    .max(1024 * 1024)
    .refine(isWeb)
    .catch(""),
}) satisfies z.ZodType<BrowserTab>;
export const tab = z.discriminatedUnion("kind", [terminal, chat, file, diff, browser, page]);

const state = z.object({
  projects: z.array(z.unknown()).max(2000),
  tabs: z.array(z.unknown()).max(10_000),
  activeTabs: z.record(z.string(), z.unknown()),
  newPlaces: z.record(z.string(), z.unknown()).optional(),
  accounts: z.array(z.unknown()).max(1000).catch([]),
  limits: z.record(z.string(), z.unknown()).catch({}),
  agentChoices: z.record(z.string(), z.unknown()).catch({}),
  pastUses: pastUses.catch([]),
  chains: chains.catch([]),
});

/** The projects of a server and what is open in them. */
export interface Told {
  projects: Project[];
  tabs: z.infer<typeof tab>[];
  activeTabs: Record<string, string>;
  accounts: Account[];
  /** By the account. */
  limits: Record<string, Limits>;
  agentChoices: AppState["agentChoices"];
  pastUses: PastUse[];
  chains: Chain[];
  /** Where the last project was created. */
  newPlace?: string;
}

/** The good ones among the values of a record; `keys` says which names they may have. */
const goodIn = <K extends string, T>(keys: z.ZodType<K>, schema: z.ZodType<T>, all: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(all).flatMap(([name, one]) => {
      const [key, value] = [keys.safeParse(name), schema.safeParse(one)];
      return key.success && value.success ? [[key.data, value.data] as const] : [];
    }),
  ) as Partial<Record<K, T>>;

/** Leaves out what is not as it should be; `null` if nothing is. */
export function readTold(said: unknown): Told | null {
  const parsed = state.safeParse(said);
  if (!parsed.success) return null;
  const { projects, tabs, activeTabs, newPlaces, accounts } = parsed.data;
  const newPlace = path.safeParse(newPlaces?.linux);
  const active = Object.entries(activeTabs).filter((entry): entry is [string, string] => typeof entry[1] === "string");
  return {
    projects: good(project, projects),
    tabs: good(tab, tabs),
    activeTabs: Object.fromEntries(active),
    accounts: good(account, accounts),
    limits: goodIn(id, limits, parsed.data.limits) as Record<string, Limits>,
    agentChoices: goodIn(provider, agentChoices, parsed.data.agentChoices),
    pastUses: parsed.data.pastUses,
    chains: parsed.data.chains,
    ...(newPlace.success ? { newPlace: newPlace.data } : {}),
  };
}

/** What a call has added there, or `null` if it is nothing the page could show. */
export const readProject = (said: unknown): Project | null => project.safeParse(said).data ?? null;

const shell = z.object({
  id: z.string().regex(/^\w+$/),
  name: text,
  env: z.literal("linux"),
}) satisfies z.ZodType<ShellInfo>;
export const readShells = (said: unknown): ShellInfo[] => (Array.isArray(said) ? good(shell, said.slice(0, 20)) : []);

/** Events that belong to a tab or a project, and go on to the page if that is one of the server. */
export const toldEvents = {
  ...chatEvents,
  tabState: z.object({
    tabId: id,
    state: z.enum(["idle", "background", "working", "attention", "exited", "error"]),
    acted: z.boolean(),
  }),
  termData: z.object({ tabId: id, data: z.string(), start: z.number() }),
  termReset: z.object({ tabId: id }),
  termExit: z.object({ tabId: id, code: z.number() }),
  gitChanged: z.object({ projectId: id }),
};
export type ToldEvent = keyof typeof toldEvents;
export const isToldEvent = (name: string): name is ToldEvent => Object.hasOwn(toldEvents, name);

export const toldStates = z.record(z.string(), toldEvents.tabState.shape.state);
export const toldProblem = z.object({ message: z.string().max(10_000) });
