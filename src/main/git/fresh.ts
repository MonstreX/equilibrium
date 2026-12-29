import { lstat, open, readlink } from "node:fs/promises";
import { join } from "node:path";
import type { EnvId } from "@shared/types";
import { realPath } from "../env/folders";
import { hostPath, isLinuxLink } from "../env/paths";
import { runIn } from "../env/run";

/** git takes a file with a zero byte in this part for a binary one. */
const PROBE = 8000;

export interface FreshDiff {
  text: string;
  /** The end of the last file is left out. */
  cut: boolean;
  /** Files that are left out as a whole. */
  hidden: number;
  /** Files that are there but cannot be read. */
  unread: string[];
}

const isGone = (error: NodeJS.ErrnoException) => error.code === "ENOENT" || error.code === "ENOTDIR";

/** Where a link leads, or nothing for an ordinary file. */
async function targetOf(env: EnvId, folder: string, name: string): Promise<string | undefined> {
  const file = join(hostPath(env, folder), name);
  try {
    return (await lstat(file)).isSymbolicLink() ? await readlink(file) : undefined;
  } catch (error) {
    if (!isLinuxLink(error as NodeJS.ErrnoException)) throw error;
    const { code, stdout, stderr } = await runIn(env, "readlink", ["-n", "--", name], { cwd: folder });
    if (code !== 0) throw new Error(stderr);
    return stdout;
  }
}

/** The beginning of a file. A link is not followed: for git its content is the name of its target. */
async function readStart(
  env: EnvId,
  folder: string,
  name: string,
  limit: number,
): Promise<{ data: Buffer; cut: boolean }> {
  const target = await targetOf(env, folder, name);
  if (target !== undefined) return { data: Buffer.from(target), cut: false };
  const file = join(hostPath(env, folder), name);
  const handle = await open(file);
  try {
    const { size } = await handle.stat();
    const data = Buffer.alloc(Math.min(size, limit));
    const { bytesRead } = await handle.read(data, 0, data.length, 0);
    return { data: data.subarray(0, bytesRead), cut: size > limit };
  } finally {
    await handle.close();
  }
}

function patchOf(name: string, data: Buffer): string {
  const head = `diff --git a/${name} b/${name}\nnew file mode 100644\n`;
  if (data.length === 0) return head;
  if (data.subarray(0, PROBE).includes(0)) return `${head}Binary files /dev/null and b/${name} differ\n`;
  const lines = data.toString("utf8").replace(/\n$/, "").split("\n");
  return `${head}--- /dev/null\n+++ b/${name}\n@@ -0,0 +1,${lines.length} @@\n${lines.map((line) => `+${line}\n`).join("")}`;
}

/**
 * Shows new files as git would show them once added. Git itself does that only for one file in a call, and there may be
 * hundreds of them.
 */
export async function freshDiff(env: EnvId, project: string, names: string[], limit: number): Promise<FreshDiff> {
  const folder = (await realPath(env, project)) ?? project;
  const result: FreshDiff = { text: "", cut: false, hidden: 0, unread: [] };
  for (const [index, name] of names.entries()) {
    const left = limit - result.text.length;
    if (left <= 0) return { ...result, hidden: names.length - index };
    const shown = name.replace(/[\r\n]/g, " ");
    try {
      // A repository inside of this one is listed as a folder.
      const isFolder = name.endsWith("/");
      const { data, cut } = isFolder ? { data: Buffer.alloc(0), cut: false } : await readStart(env, folder, name, left);
      result.text += patchOf(shown, data);
      result.cut ||= cut;
    } catch (error) {
      // The file may have been removed since git has listed it.
      if (!isGone(error as NodeJS.ErrnoException)) result.unread.push(shown);
    }
  }
  return result;
}
