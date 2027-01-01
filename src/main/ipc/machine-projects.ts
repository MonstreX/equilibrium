import { isDeepStrictEqual } from "node:util";
import { serverOf } from "@shared/env";
import { arranged } from "@shared/groups";
import { isFulfilled, type ProjectLooks, type ProjectWish, type Wished } from "@shared/machines";
import type { AppState, Project } from "@shared/types";
import type { Store } from "../store";
import { changeLooks } from "./projects";
import { neighbourOf } from "./tabs";

/**
 * Projects of servers (ADR-0015) stand in the list of this core only with their looks and their place in the sidebar, so
 * that they are shown without a connection, too. Everything in them belongs to the core on their server. What the user
 * wants of them while it cannot hear it is kept here, and holds until the server has done it.
 */

/** Shows another project if the one that was shown is not there any more or was put aside. */
function leave(state: AppState, before: Project[]): void {
  const { activeProjectId: active } = state;
  const now = state.projects.find(({ id }) => id === active);
  if (active === null || (now && !now.inactive)) return;
  const next = neighbourOf(now ? state.projects : before, active);
  state.activeProjectId = state.projects.some(({ id }) => id === next) ? next : null;
}

function setInactive(project: Project, inactive: boolean): void {
  if (inactive) project.inactive = true;
  else delete project.inactive;
}

/** `change` does at once to the list what the user wants of a project of a server. `false`: it is one of this computer. */
function keep(
  store: Pick<Store, "state" | "update">,
  projectId: string,
  wanted: Omit<Wished, "server">,
  change: (state: AppState, project: Project) => void,
): boolean {
  const project = store.state.projects.find(({ id }) => id === projectId);
  const server = project && serverOf(project.env);
  if (!server) return false;
  store.update((state) => {
    const { [projectId]: before, ...others } = state.wishes ?? {};
    const looks = { ...before?.looks, ...wanted.looks };
    state.wishes = { ...others, [projectId]: { ...before, ...wanted, server, looks } };
    change(state, project);
  });
  return true;
}

export const keepLooks = (store: Pick<Store, "state" | "update">, projectId: string, looks: ProjectLooks): boolean =>
  keep(store, projectId, { looks }, (_state, project) => changeLooks(project, looks));

export function keepWish(store: Pick<Store, "state" | "update">, projectId: string, wish: ProjectWish): boolean {
  return keep(store, projectId, { wish }, (state, project) => {
    const before = state.projects;
    if (wish === "remove") state.projects = before.filter((one) => one !== project);
    else setInactive(project, wish === "rest");
    if (wish === "return") state.activeProjectId = projectId;
    leave(state, before);
  });
}

/** What is left of a wish when its server has told how the project is, or `undefined` if nothing is. */
function openPart({ server, wish, looks }: Wished, project: Project | undefined): Wished | undefined {
  if (!project) return undefined;
  const wanted = { ...project };
  changeLooks(wanted, looks ?? {});
  const hasLooks = isDeepStrictEqual(wanted, project);
  const isDone = wish === undefined || isFulfilled(wish, project);
  if (hasLooks && isDone) return undefined;
  return { server, ...(isDone ? {} : { wish }), ...(hasLooks ? {} : { looks }) };
}

/** The projects a server has told, as the user wants them. What it has done is forgotten. */
function asWished(state: AppState, machineId: string, told: Project[]): Project[] {
  const open = Object.entries(state.wishes ?? {}).flatMap(([id, wished]) => {
    const project = told.find((one) => one.id === id);
    const left = wished.server === machineId ? openPart(wished, project) : wished;
    return left ? [[id, left] as const] : [];
  });
  const wishes = new Map(open);
  state.wishes = Object.fromEntries(open);
  return told.flatMap((one) => {
    const { wish, looks = {} } = wishes.get(one.id) ?? {};
    if (wish === "remove") return [];
    const project = { ...one };
    changeLooks(project, looks);
    if (wish) setInactive(project, wish === "rest");
    return [project];
  });
}

/** The server has told which projects it has, with the environment they have here. */
export function followMachine(store: Pick<Store, "state" | "update">, machineId: string, told: Project[]): void {
  if (!store.state.settings.machines.some(({ id }) => id === machineId)) return;
  store.update((state) => {
    const before = state.projects;
    const others = new Set(before.filter((one) => serverOf(one.env) !== machineId).map(({ id }) => id));
    const news = new Map(
      asWished(state, machineId, told)
        .filter(({ id, env }) => serverOf(env) === machineId && !others.has(id))
        .map((one) => [one.id, one]),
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
  const wishes = Object.entries(state.wishes ?? {}).filter(([, { server }]) => machines.has(server));
  state.wishes = Object.fromEntries(wishes);
  state.disconnected = state.disconnected?.filter((id) => machines.has(id));
  leave(state, before);
}

/** The user has disconnected a server, or wants it again. */
export function leaveMachine(store: Pick<Store, "state" | "update">, machineId: string, isLeft: boolean): void {
  const { disconnected = [], settings } = store.state;
  const isKnown = settings.machines.some(({ id }) => id === machineId);
  if (!isKnown || disconnected.includes(machineId) === isLeft) return;
  store.update((state) => {
    state.disconnected = isLeft ? [...disconnected, machineId] : disconnected.filter((id) => id !== machineId);
  });
}
