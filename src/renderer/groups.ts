import { arranged, dropOf, headId } from "@shared/groups";
import { inOrder } from "@shared/order";
import type { AppState } from "@shared/types";
import { sendShown, useView } from "./state";

/** Puts projects into a group, or out of all with `null`, and in this order. */
export function placeProjects(groupId: string | null, ids: string[]): void {
  const change = ({ projects, groups }: AppState) => {
    const moved = projects.map((project) =>
      ids.includes(project.id) ? { ...project, groupId: groupId ?? undefined } : project,
    );
    return { projects: arranged(moved, groups, ids) };
  };
  sendShown(change, "placeProjects", groupId, ids);
}

/** From the menu a project comes last in its new group. */
export function moveToGroup(projectId: string, groupId: string | null): void {
  const { projects = [] } = useView.getState().app ?? {};
  const members = projects.filter((project) => (project.groupId ?? null) === groupId && project.id !== projectId);
  placeProjects(groupId, [...members.map(({ id }) => id), projectId]);
}

/** `rows` of the sidebar after a project has been dragged to its new place. */
export function dropProject(rows: string[], dropped: string): void {
  const { projects = [] } = useView.getState().app ?? {};
  // Those that are put aside are not in the list; they come last in their group.
  const active = projects.filter(({ inactive }) => !inactive);
  const { groupId, ids } = dropOf(rows, dropped, active);
  placeProjects(groupId, ids);
}

export function sortGroups(ids: string[]): void {
  const change = ({ projects, groups }: AppState) => {
    const sorted = inOrder(groups, ids);
    return { groups: sorted, projects: arranged(projects, sorted) };
  };
  sendShown(change, "reorderGroups", ids);
}

export function foldGroup(groupId: string, folded: boolean): void {
  const change = ({ groups }: AppState) => ({
    groups: groups.map((group) => (group.id === groupId ? { ...group, folded } : group)),
  });
  sendShown(change, "updateGroup", groupId, { folded });
}

export function foldOthers(groupId: string): void {
  for (const { id, folded } of useView.getState().app?.groups ?? []) {
    if (folded !== (id !== groupId)) foldGroup(id, id !== groupId);
  }
}

/** The same for the group with this row, while a project is dragged over it. */
export function foldHead(head: string, folded: boolean): void {
  const group = useView.getState().app?.groups.find(({ id }) => headId(id) === head);
  if (group) foldGroup(group.id, folded);
}
