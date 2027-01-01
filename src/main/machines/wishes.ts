import { isFulfilled } from "@shared/machines";
import { t } from "@shared/texts";
import type { AppState, Project } from "@shared/types";
import type { Reply } from "../ipc/dispatch";
import { argsThere } from "./names";

/**
 * What the user can decide of a project without a connection to its server. The own core keeps it in the list and holds to
 * it, see `ipc/machine-projects.ts`; the server hears of it as soon as it is there.
 */
const WISHES = new Set(["updateProject", "removeProject", "setProjectInactive"]);

/** The own core has to know of it: the server cannot be asked, or it has not done yet what the user wanted before. */
export function isWish(method: string, [projectId]: unknown[], state: AppState | undefined, isConnected: boolean) {
  return WISHES.has(method) && (!isConnected || Object.hasOwn(state?.wishes ?? {}, String(projectId)));
}

/** Tells a server that is there what was wanted meanwhile. Returns what has not worked. */
export async function fulfil(
  { wishes = {} }: Pick<AppState, "wishes">,
  there: { machineId: string; projects: Project[]; call(method: string, args: unknown[]): Promise<Reply> },
): Promise<string[]> {
  const { machineId, projects } = there;
  const calls = Object.entries(wishes).flatMap(([id, { server, wish, looks }]) => {
    const project = projects.find((one) => one.id === id);
    if (server !== machineId || !project) return [];
    if (wish === "remove") return [there.call("removeProject", [id])];
    const hasLooks = Object.keys(looks ?? {}).length > 0;
    return [
      ...(hasLooks ? [there.call("updateProject", argsThere(machineId, "updateProject", [id, looks]))] : []),
      ...(wish && !isFulfilled(wish, project) ? [there.call("setProjectInactive", [id, wish === "rest"])] : []),
    ];
  });
  const replies = await Promise.all(calls);
  return replies.flatMap((reply) => (reply.ok ? [] : [reply.error || t().machines.connectionLost]));
}
