import { inOrder } from "./order";

/** Pictures a group can have, drawn in `renderer/icons/GroupIcon.tsx`. */
export const GROUP_ICONS = [
  "folder",
  "briefcase",
  "home",
  "people",
  "star",
  "heart",
  "flag",
  "rocket",
  "bolt",
  "bulb",
  "code",
  "terminal",
  "bug",
  "tools",
  "flask",
  "box",
  "server",
  "database",
  "cloud",
  "globe",
  "phone",
  "lock",
  "mail",
  "chart",
  "coin",
  "cart",
  "book",
  "music",
  "camera",
  "game",
  "cup",
  "leaf",
  "sun",
  "moon",
] as const;
export type GroupIconId = (typeof GROUP_ICONS)[number];

export interface ProjectGroup {
  id: string;
  name: string;
  icon: GroupIconId;
  color: string;
  folded: boolean;
}

/** What the user says of a group; `projectIds` are all its projects in their order. */
export interface GroupInput extends Pick<ProjectGroup, "name" | "icon" | "color"> {
  projectIds: string[];
}

interface Member {
  id: string;
  groupId?: string;
}

/**
 * The projects as the sidebar shows them: group after group, and those without one at the end. Those of `ids` get this
 * order among themselves. Everything that goes through the projects one by one relies on it.
 */
export function arranged<T extends Member>(projects: T[], groups: { id: string }[], ids: string[] = []): T[] {
  const places = new Map(groups.map(({ id }, index) => [id, index]));
  const place = ({ groupId }: T) => places.get(groupId ?? "") ?? groups.length;
  return inOrder(projects, ids).toSorted((a, b) => place(a) - place(b));
}

export interface Section<T> {
  /** None: the projects without a group. */
  group?: ProjectGroup;
  projects: T[];
}

/** The groups with their projects, and last the projects without a group. */
export function sectionsOf<T extends Member>(projects: T[], groups: ProjectGroup[]): Section<T>[] {
  const isKnown = new Set(groups.map(({ id }) => id));
  return [
    ...groups.map((group) => ({ group, projects: projects.filter(({ groupId }) => groupId === group.id) })),
    { projects: projects.filter(({ groupId }) => groupId === undefined || !isKnown.has(groupId)) },
  ];
}

/** The rows of the sidebar that begin a group, among the ids of the projects. The last part has no group. */
const HEAD = "group:";
export const headId = (groupId = ""): string => `${HEAD}${groupId}`;

/**
 * Where a project has been dropped: the group whose row is above it, and the projects of that group in their new order.
 * `rows`: the visible rows from top to bottom. A folded group shows none of its projects, so the new one comes last.
 */
export function dropOf(rows: string[], dropped: string, projects: Member[]): { groupId: string | null; ids: string[] } {
  const isHead = (row: string) => row.startsWith(HEAD);
  const head = rows.slice(0, rows.indexOf(dropped)).findLastIndex(isHead);
  const end = rows.findIndex((row, index) => index > head && isHead(row));
  const shown = rows.slice(head + 1, end < 0 ? undefined : end);
  const groupId = rows[head]?.slice(HEAD.length) || null;
  const hidden = projects.filter((project) => (project.groupId ?? null) === groupId && !shown.includes(project.id));
  return { groupId, ids: [...hidden.map(({ id }) => id), ...shown] };
}
