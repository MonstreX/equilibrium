import type { EnvId } from "@shared/types";
import { conversationsKey, surePath } from "../../env/folders";
import { hostPath, joinEnv } from "../../env/paths";
import { homeOf } from "../../env/run";

/** The default profile of Claude Code; its conversations are common for all the others. */
export async function mainProfile(env: EnvId): Promise<string> {
  return joinEnv(env, await homeOf(env), ".claude");
}

/** Folder with those of all projects, as Windows sees it. */
export async function conversationsRoot(env: EnvId): Promise<string> {
  const folder = joinEnv(env, await mainProfile(env), "projects");
  return hostPath(env, (await surePath(env, folder)) ?? folder);
}

/** Folder with the conversations of a project, as Windows sees it. */
export async function conversationsFolder(env: EnvId, projectPath: string): Promise<string> {
  const folder = joinEnv(env, await mainProfile(env), "projects", await conversationsKey(env, projectPath));
  // Windows cannot follow the links of Linux.
  return hostPath(env, (await surePath(env, folder)) ?? folder);
}
