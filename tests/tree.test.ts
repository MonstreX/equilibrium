import { expect, it } from "vitest";
import { allIn, type Tree, treeOf } from "../src/shared/tree";

/** Folders as `name/` with what is in them, everything else by its name. */
const drawn = ({ folders, leaves }: Tree<string>): unknown[] => [
  ...folders.map(({ name, tree }) => [`${name}/`, ...drawn(tree)]),
  ...leaves.map(({ name }) => name),
];
const tree = (...names: string[]) => treeOf(names, (name) => name);

it("puts folders first and everything in the order of its names", () => {
  expect(drawn(tree("main", "fix/b", "fix/a", "develop", "chore/x", "chore/y"))).toEqual([
    ["chore/", "x", "y"],
    ["fix/", "a", "b"],
    "develop",
    "main",
  ]);
});

it("makes one line of folders that have nothing but one folder in them", () => {
  expect(drawn(tree("src/main/git/a.ts", "src/main/git/b.ts"))).toEqual([["src/main/git/", "a.ts", "b.ts"]]);
  expect(drawn(tree("src/main/git/a.ts", "src/main/b.ts"))).toEqual([["src/main/", ["git/", "a.ts"], "b.ts"]]);
});

it("names each folder by its whole path, also a joined one", () => {
  const { folders } = tree("a/b/one", "a/b/two", "c/b/three");
  expect(folders.map(({ name, path }) => [name, path])).toEqual([
    ["a/b", "a/b"],
    ["c/b", "c/b"],
  ]);
});

it("takes a name that is a folder and a leaf as well", () => {
  expect(drawn(tree("a", "a/b"))).toEqual([["a/", "b"], "a"]);
});

it("gives back everything that is in it, in the order of the lines", () => {
  expect(allIn(tree("main", "fix/b", "fix/a/c"))).toEqual(["fix/a/c", "fix/b", "main"]);
  expect(allIn(tree())).toEqual([]);
});
