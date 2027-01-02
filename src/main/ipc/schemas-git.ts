import type { GitApi } from "@shared/git";
import { z } from "zod";

const id = z.string().min(1).max(100);
/** Of a file, a branch or a server. What it names is looked up before git gets it. */
const name = z.string().min(1).max(4096);
export const hash = z.string().regex(/^[0-9a-f]{7,64}$/);
const commit = hash.nullable();
const message = z.string().max(200_000);

export const gitSchemas = {
  gitStatus: z.tuple([id]),
  gitBranches: z.tuple([id]),
  gitCheckout: z.union([z.tuple([id, name]), z.tuple([id, name, name])]),
  gitNewBranch: z.union([z.tuple([id, name]), z.tuple([id, name, hash])]),
  gitHistory: z.tuple([id, z.strictObject({ count: z.int().min(1), isAll: z.boolean(), words: z.string().max(1000) })]),
  gitCommitDetails: z.tuple([id, hash]),
  gitDiff: z.union([z.tuple([id, commit]), z.tuple([id, commit, name])]),
  gitStage: z.tuple([id, z.array(name).max(200_000), z.boolean()]),
  gitLastCommit: z.tuple([id]),
  gitCommit: z.union([z.tuple([id, message]), z.tuple([id, message, hash])]),
  gitUndoCommit: z.tuple([id, hash]),
  gitMerge: z.union([z.tuple([id, name]), z.tuple([id, name, name])]),
  gitAbortMerge: z.tuple([id]),
  gitStash: z.tuple([id, message]),
  gitStashPop: z.tuple([id]),
  gitFetch: z.tuple([id]),
  gitPull: z.tuple([id]),
  gitToPush: z.tuple([id]),
  gitPush: z.tuple([id, z.strictObject({ remote: name, branch: name, hash })]),
  gitToPull: z.union([z.tuple([id]), z.tuple([id, name])]),
  gitPullDiff: z.tuple([id, hash, hash, name]),
  gitPullWay: z.tuple([id, name, name]),
  gitSendPull: z.tuple([
    id,
    z.strictObject({
      how: z.enum(["push", "request", "both"]),
      way: z.enum(["gh", "page", "server"]),
      shown: z.strictObject({
        ...{ remote: name, branch: name, hash, sent: hash.optional(), base: name, baseHash: hash },
      }),
      ...{ title: z.string().max(1000), text: message, isDraft: z.boolean() },
    }),
  ]),
  gitStop: z.tuple([id]),
} satisfies { [K in keyof GitApi]: z.ZodType<Parameters<GitApi[K]>> };
