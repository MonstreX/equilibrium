import { serverOf } from "@shared/env";
import { arranged } from "@shared/groups";
import type { AppState, Project } from "@shared/types";
import type { Store } from "../store";
import { neighbourOf } from "./tabs";

/**
 * Projects of servers (ADR-0015) stand in the list of this core only with their looks and their place in the sidebar, so
 * that they are shown without a connection, too. Everything in them belongs to the core on their server.
 */

/** Shows another project if the one that was shown is not there any more or was put aside. */
function leave(state: AppState, before: Project[]): void {
  const { activeProjectId: active } = state;
  const now = state.projects.find(({ id }) => id === active);
  if (active === null || (now && !now.inactive)) return;
  const next = neighbourOf(now ? state.projects : before, active);
  state.activeProjectId = state.projects.some(({ id }) => id === next) ? next : null;
}

/** The server has told which projects it has, with the environment they have here. */
export function followMachine(store: Pick<Store, "state" | "update">, machineId: string, told: Project[]): void {
  if (!store.state.settings.machines.some(({ id }) => id === machineId)) return;
  store.update((state) => {
    const before = state.projects;
    const others = new Set(before.filter((one) => serverOf(one.env) !== machineId).map(({ id }) => id));
    const news = new Map(
      told.filter(({ id, env }) => serverOf(env) === machineId && !others.has(id)).map((one) => [one.id, one]),
    );
    const kept = before.flatMap((one) => {
      if (serverOf(one.env) !== machineId) return [one];
      const now = news.get(one.id);
      news.delete(one.id);
      const { groupId } = one;
      return now ? [{ ...now, ...(groupId === undefined ? {} : { groupId }) }] : [];
    });
    state.projects = arranged([...kept, ...news.values()], state.groups);
    leave(state, before);
  });
}

/** Projects go with their server, but only from the list. */
export function forgetMachines(state: AppState): void {
  const machines = new Set(state.settings.machines.map(({ id }) => id));
  const before = state.projects;
  state.projects = before.filter(({ env }) => {
    const server = serverOf(env);
    return server === null || machines.has(server);
  });
  leave(state, before);
}
