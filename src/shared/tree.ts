/** A tree out of names with slashes: branches, or files with their folders. */
export interface Tree<T> {
  folders: Folder<T>[];
  leaves: { name: string; item: T }[];
}

export interface Folder<T> {
  /** Folders with nothing but one folder in them are one line: `main/git`. */
  name: string;
  /** Its whole name, which no other folder has. */
  path: string;
  tree: Tree<T>;
}

const byName = ({ name }: { name: string }, other: { name: string }) => name.localeCompare(other.name);

function joined<T>(folder: Folder<T>): Folder<T> {
  const [only, ...others] = folder.tree.folders;
  if (!only || others.length > 0 || folder.tree.leaves.length > 0) return folder;
  return { ...only, name: `${folder.name}/${only.name}` };
}

/** Folders come first, everything in the order of its names. */
export function treeOf<T>(items: readonly T[], pathOf: (item: T) => string): Tree<T> {
  const build = (parts: { rest: string; item: T }[], above: string): Tree<T> => {
    const inside = new Map<string, { rest: string; item: T }[]>();
    const leaves: Tree<T>["leaves"] = [];
    for (const { rest, item } of parts) {
      const slash = rest.indexOf("/");
      if (slash < 0) {
        leaves.push({ name: rest, item });
        continue;
      }
      const name = rest.slice(0, slash);
      const known = inside.get(name);
      const next = { rest: rest.slice(slash + 1), item };
      if (known) known.push(next);
      else inside.set(name, [next]);
    }
    const folders = [...inside].map(([name, content]) => {
      const path = `${above}${name}`;
      return joined({ name, path, tree: build(content, `${path}/`) });
    });
    return { folders: folders.sort(byName), leaves: leaves.sort(byName) };
  };
  return build(
    items.map((item) => ({ rest: pathOf(item), item })),
    "",
  );
}

/** Everything in it, also in the folders. */
export const allIn = <T>({ folders, leaves }: Tree<T>): T[] => [
  ...folders.flatMap(({ tree }) => allIn(tree)),
  ...leaves.map(({ item }) => item),
];
