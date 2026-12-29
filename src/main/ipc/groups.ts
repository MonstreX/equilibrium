import { randomUUID } from "node:crypto";
import { arranged, type GroupInput, type ProjectGroup } from "@shared/groups";
import { inOrder } from "@shared/order";
import { t } from "@shared/texts";
import type { AppState, Project } from "@shared/types";
import type { Store } from "../store";
import type { CoreHandlers } from "./dispatch";

function groupIn(state: AppState, id: string): ProjectGroup {
  const group = state.groups.find((one) => one.id === id);
  if (!group) throw new Error(t().common.groupNotFound);
  return group;
}

/** Changes the projects themselves: other work holds on to them while it waits for a program. */
function moveInto(state: AppState, groupId: string | null, ids: string[]): void {
  for (const project of state.projects) {
    if (!ids.includes(project.id)) continue;
    if (groupId === null) delete project.groupId;
    else project.groupId = groupId;
  }
  state.projects = arranged(state.projects, state.groups, ids);
}

/** The project comes last in the group, unless that has been removed meanwhile. */
export function joinGroup(store: Store, project: Project, groupId: string): void {
  const { groups, projects } = store.state;
  if (project.groupId === groupId || !groups.some(({ id }) => id === groupId)) return;
  const members = projects.filter((one) => one.groupId === groupId);
  store.update((state) =>
    moveInto(
      state,
      groupId,
      [...members, project].map(({ id }) => id),
    ),
  );
}

/** Those that are not named any more leave the group. */
function setMembers(state: AppState, groupId: string, ids: string[]): void {
  const left = state.projects.filter((project) => project.groupId === groupId && !ids.includes(project.id));
  for (const project of left) delete project.groupId;
  moveInto(state, groupId, ids);
}

export function addGroup(store: Store, { projectIds, ...looks }: GroupInput): ProjectGroup {
  const group: ProjectGroup = { id: randomUUID(), ...looks, folded: false };
  store.update((state) => {
    state.groups.push(group);
    setMembers(state, group.id, projectIds);
  });
  return group;
}

export function updateGroup(
  store: Store,
  id: string,
  { projectIds, ...patch }: Partial<GroupInput & Pick<ProjectGroup, "folded">>,
): void {
  const group = groupIn(store.state, id);
  store.update((state) => {
    Object.assign(group, patch);
    if (projectIds) setMembers(state, id, projectIds);
  });
}

/** Its projects stay, without a group. */
export function removeGroup(store: Store, id: string): void {
  groupIn(store.state, id);
  store.update((state) => {
    setMembers(state, id, []);
    state.groups = state.groups.filter((group) => group.id !== id);
    state.projects = arranged(state.projects, state.groups);
  });
}

export function reorderGroups(store: Store, ids: string[]): void {
  store.update((state) => {
    state.groups = inOrder(state.groups, ids);
    state.projects = arranged(state.projects, state.groups);
  });
}

/** Puts projects into a group, or out of all with `null`, and in this order. */
export function placeProjects(store: Store, groupId: string | null, ids: string[]): void {
  if (groupId !== null) groupIn(store.state, groupId);
  store.update((state) => moveInto(state, groupId, ids));
}

type GroupMethod = "addGroup" | "updateGroup" | "removeGroup" | "reorderGroups" | "placeProjects";

export const groupHandlers = (store: Store): Pick<CoreHandlers, GroupMethod> => ({
  addGroup: (group) => addGroup(store, group),
  updateGroup: (id, patch) => updateGroup(store, id, patch),
  removeGroup: (id) => removeGroup(store, id),
  reorderGroups: (ids) => reorderGroups(store, ids),
  placeProjects: (groupId, ids) => placeProjects(store, groupId, ids),
});
