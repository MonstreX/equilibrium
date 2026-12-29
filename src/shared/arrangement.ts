/** The panel of projects, the work area with the tabs, and the panel of files and git. */
export type Part = "projects" | "main" | "files";

/** The parts of the window from left to right. */
export const ARRANGEMENTS = [
  "projects-main-files",
  "files-main-projects",
  "projects-files-main",
  "files-projects-main",
  "main-projects-files",
  "main-files-projects",
] as const;
export type Arrangement = (typeof ARRANGEMENTS)[number];

export const partsOf = (arrangement: Arrangement): Part[] => arrangement.split("-") as Part[];

/** The side of the work area a panel is on. */
export function sideOf(arrangement: Arrangement, panel: Part): "left" | "right" {
  const parts = partsOf(arrangement);
  return parts.indexOf(panel) < parts.indexOf("main") ? "left" : "right";
}

/** The arrangement after the parts that can be seen got a new order; a hidden panel keeps its place. */
export function rearranged(arrangement: Arrangement, seen: string[]): Arrangement {
  const next = [...seen];
  const wanted = partsOf(arrangement).map((part) => (seen.includes(part) ? next.shift() : part));
  return ARRANGEMENTS.find((one) => one === wanted.join("-")) ?? arrangement;
}
