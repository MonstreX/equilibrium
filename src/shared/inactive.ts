import type { AppState } from "./types";

/** The tabs of the inactive projects. Nothing runs in them, whatever was heard of them last. */
export function restingTabs({ projects, tabs }: Pick<AppState, "projects" | "tabs">): Set<string> {
  const inactive = new Set(projects.filter((project) => project.inactive).map(({ id }) => id));
  return new Set(tabs.filter(({ projectId }) => inactive.has(projectId)).map(({ id }) => id));
}
