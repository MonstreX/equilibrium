import { t } from "@shared/texts";
import type { GitFileChange, GitStatus } from "@shared/types";

/** Letters of git and the statuses that have a colour. As in the IDEs of JetBrains a renamed file counts as modified. */
const COLORS: Record<string, string> = {
  M: "modified",
  R: "modified",
  T: "modified",
  A: "added",
  C: "added",
  D: "deleted",
  U: "conflict",
  "?": "new",
  "!": "ignored",
  // A folder with changes inside.
  "•": "modified",
};

/** Class for the name of a file with this status. */
export const statusClass = (status: string | undefined): string =>
  status ? ` git-status--${COLORS[status] ?? "modified"}` : "";

export function statusText(status: string): string {
  if (status === "•") return t().files.hasChanges;
  const names: Record<string, string> = t().files.states;
  return names[status] ?? status;
}

/** The name with its status in words, for the hint. */
export const withStatus = (name: string, status: string | undefined): string =>
  status ? `${name} (${statusText(status)})` : name;

/** Paths that git knew and that are no longer there: of deleted files and of those moved to another place. */
const pathsLeft = (changes: GitFileChange[]): string[] =>
  changes.flatMap(({ path, status, oldPath }) => {
    if (status === "D") return oldPath ? [path, oldPath] : [path];
    return status === "R" && oldPath ? [oldPath] : [];
  });

interface Kind {
  dir?: boolean;
  /** The path may be spelled in another way than git does it. */
  anyCase?: boolean;
}

/** Letter of git for a file or a folder of the project; `undefined` if it has no changes. */
export function statusOf(status: GitStatus | undefined, path: string, { dir, anyCase }: Kind = {}): string | undefined {
  if (!status) return undefined;
  const { changes, ignored } = status;
  const spelled = (name: string) => (anyCase ? name.toLowerCase() : name);
  const wanted = spelled(path);
  if (dir) {
    // A repository inside of this one is listed itself, a new one with `/` at the end. Anything else with the name of the
    // folder, and all that is deleted, is something whose place it has taken.
    const own = changes.find(
      (change) => change.dir && change.status !== "D" && spelled(change.path).replace(/\/$/, "") === wanted,
    );
    if (own) return own.status;
    const names = [...changes.map((change) => change.path), ...pathsLeft(changes)];
    return names.some((name) => spelled(name).startsWith(`${wanted}/`)) ? "•" : undefined;
  }
  // After a change of the case alone, git may list the old name as deleted next to the new one.
  const own =
    changes.find((change) => change.path === path) ??
    changes.find((change) => change.status !== "D" && spelled(change.path) === wanted);
  if (own && own.status !== "D") return own.status;
  const has = (names: string[]) => names.some((name) => spelled(name) === wanted);
  // Also a file that was taken out of git and stays on the disk.
  if (has(ignored ?? [])) return "!";
  return has(pathsLeft(changes)) ? "D" : undefined;
}
