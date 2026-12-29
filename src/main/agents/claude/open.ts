import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { EnvId } from "@shared/types";
import { hostPath, joinEnv } from "../../env/paths";
import type { Conversations, OpenConversation } from "../module";

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

/** The number becomes a part of a command, so nothing else is accepted. */
const SESSION_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** `"unread"` stands for a file that is there but tells nothing: the agent may be writing it at this moment. */
async function readRecord(file: string, pid: number): Promise<OpenConversation | null | "unread"> {
  try {
    const { sessionId, cwd, kind, procStart } = JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>;
    // Agents that another agent or a script has started have no user to talk to.
    if (kind !== undefined && kind !== "interactive") return null;
    if (typeof sessionId !== "string" || !SESSION_ID.test(sessionId) || typeof cwd !== "string") return null;
    // Versions that do not tell the start cannot be told from what they have left behind.
    if (typeof procStart !== "string") return null;
    return { pid, start: procStart, sessionId, cwd };
  } catch (error) {
    return isMissing(error) ? null : "unread";
  }
}

/**
 * Claude Code keeps a small file about every process, also after `/clear` and `/resume` inside of it. A process that was
 * ended by force leaves its file behind, so the caller checks which of the processes are still there. `unread` are the
 * numbers of the processes whose files cannot be read now.
 */
export async function openConversations(env: EnvId, profile: string): Promise<Conversations> {
  const folder = hostPath(env, joinEnv(env, profile, "sessions"));
  const names = await readdir(folder).catch((error) => {
    if (isMissing(error)) return [];
    throw error;
  });
  const pids = names.filter((name) => /^\d{1,9}\.json$/.test(name)).map((name) => Number.parseInt(name, 10));
  const records = await Promise.all(pids.map((pid) => readRecord(join(folder, `${pid}.json`), pid)));
  return {
    open: records.filter((record) => record !== null && record !== "unread"),
    unread: pids.filter((_pid, index) => records[index] === "unread"),
  };
}
