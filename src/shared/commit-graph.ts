/** Where the lines beside a list of commits run: every line has a lane from the top to the commit it leads to. */

interface GraphLine {
  from: number;
  to: number;
  /** The upper half ends at the commit, the lower one begins there; a whole one passes by. */
  part: "upper" | "lower" | "whole";
}

export interface GraphRow {
  /** That of the commit itself. */
  lane: number;
  /** Lanes that are in use in this row. */
  width: number;
  lines: GraphLine[];
}

interface Node {
  hash: string;
  parents: string[];
}

/**
 * The commits come as git gives them in the order of their history, each before its parents. A row depends only on those
 * above it, so nothing moves when more of them are read.
 */
export function graphOf(commits: readonly Node[]): GraphRow[] {
  /** The commit each lane leads to. */
  let lanes: (string | null)[] = [];
  const free = () => {
    const index = lanes.indexOf(null);
    return index < 0 ? lanes.length : index;
  };
  return commits.map(({ hash, parents }) => {
    const before = lanes;
    const waiting = before.indexOf(hash);
    const lane = waiting < 0 ? free() : waiting;
    const lines = before.flatMap((leadsTo, from): GraphLine[] => {
      if (leadsTo === null) return [];
      return [leadsTo === hash ? { from, to: lane, part: "upper" } : { from, to: from, part: "whole" }];
    });
    lanes = before.map((leadsTo) => (leadsTo === hash ? null : leadsTo));
    const [first, ...others] = parents;
    lanes[lane] = first ?? null;
    if (first) lines.push({ from: lane, to: lane, part: "lower" });
    for (const parent of others) {
      const known = lanes.indexOf(parent);
      const to = known < 0 ? free() : known;
      lanes[to] = parent;
      lines.push({ from: lane, to, part: "lower" });
    }
    while (lanes.at(-1) === null) lanes.pop();
    return { lane, width: Math.max(before.length, lanes.length, lane + 1), lines };
  });
}
