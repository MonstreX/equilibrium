import type { GitFileChange } from "@shared/git";

/** How much goes into the next commit. */
export type Tick = "none" | "part" | "all";

/**
 * Ticked only by itself and never together with others: a tick says that a conflict is solved, and a repository inside of
 * this one would become a mere pointer to one of its commits.
 */
export const isAlone = ({ status, dir }: GitFileChange): boolean => status === "U" || (status === "?" && dir === true);

/** The tick of a folder or of everything; nothing if there is nothing to tick in it. */
export function tickOf(changes: GitFileChange[]): Tick | undefined {
  const ticks = changes.filter((change) => !isAlone(change)).map(({ staged }): Tick => staged ?? "none");
  if (ticks.length === 0) return undefined;
  return ticks.every((tick) => tick === ticks[0]) ? ticks[0] : "part";
}

/** The changes as they will be when git has done what the user has just clicked. */
export function withWanted(changes: GitFileChange[], wanted: ReadonlyMap<string, boolean>): GitFileChange[] {
  if (wanted.size === 0) return changes;
  return changes.map((change) => {
    const isOn = wanted.get(change.path);
    if (isOn === undefined) return change;
    const { staged: _, ...rest } = change;
    return isOn ? { ...rest, staged: "all" } : rest;
  });
}
