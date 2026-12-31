import type { FoundSessions, KeptSessions, Look, SavedSession, TextMatch, TextProgress } from "@shared/api";
import type { Chain, PastUse } from "@shared/session-choice";
import { z } from "zod";
import { agentAnswers, choice, part } from "./agents";
import { listOf, moment, path, provider, text } from "./forms";
import { envHere } from "./names";

/** What a server may tell of the conversations its agents have kept. */

const sessionId = z.string().min(1).max(200);
const ref = { env: z.literal("linux"), provider, sessionId, place: text.optional() };

const session = z.object({
  ...ref,
  // The first message stands for a title, and nobody has cut it.
  title: z.string(),
  updatedAt: moment,
  folder: path,
  projectId: z.string().optional(),
  isArchived: z.boolean(),
  createdAt: moment.optional(),
  size: z.number().optional(),
  branch: text.optional(),
  model: text.optional(),
  isOld: z.boolean().optional(),
}) satisfies z.ZodType<SavedSession>;
const sessions = listOf(session);

const match = z.object({
  ...ref,
  count: z.number(),
  quote: z.string(),
  isMine: z.boolean(),
  at: moment.optional(),
}) satisfies z.ZodType<TextMatch>;

const { items, hasEarlier } = agentAnswers.earlier.shape;

/** Answers to calls. */
export const pastAnswers = {
  kept: listOf(
    z.object({ env: z.literal("linux"), provider, at: moment.optional(), sessions }) satisfies z.ZodType<KeptSessions>,
  ),
  found: z.object({
    sessions,
    isWhole: z.boolean(),
    isStopped: z.boolean().optional(),
  }) satisfies z.ZodType<FoundSessions>,
  matches: listOf<TextMatch>(match),
  progress: z.object({
    left: z.number(),
    total: z.number(),
    missing: z.number().optional(),
    isStopped: z.boolean().optional(),
  }) satisfies z.ZodType<TextProgress>,
  look: z.object({ items, hasEarlier, problem: z.string().optional() }) satisfies z.ZodType<Look>,
  left: z.array(z.object({ sessionId, reason: z.string() })),
};

/** In the state: how they go on. */
export const pastUses = listOf(choice.omit({ provider: true }).extend({ sessionId }) satisfies z.ZodType<PastUse>);
export const chains = listOf(
  part
    .pick({ mark: true, first: true, due: true })
    .extend({ sessionId, before: z.array(part) }) satisfies z.ZodType<Chain>,
);

/** Whose answer it is, and which projects it may speak of. */
export interface Teller {
  machineId: string;
  owns(projectId: string): boolean;
}

/** With the names of this computer. The page goes on in the project a conversation names, so it must be one of the server. */
export function sessionsHere(teller: Teller, all: SavedSession[]): SavedSession[] {
  const env = envHere(teller.machineId);
  return all.map(({ projectId, ...one }) => ({
    ...one,
    env,
    ...(projectId !== undefined && teller.owns(projectId) ? { projectId } : {}),
  }));
}
