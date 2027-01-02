import { expect, it } from "vitest";
import { graphOf } from "../src/shared/commit-graph";

/** `"c a b"` is the commit c with the parents a and b. */
const graph = (...commits: string[]) =>
  graphOf(
    commits.map((commit) => {
      const [hash, ...parents] = commit.split(" ");
      return { hash, parents };
    }),
  );
/** Each row as its lane and its lines: `^` ends at the commit, `v` begins there, `|` passes by. */
const SIGNS = { upper: "^", lower: "v", whole: "|" };
const drawn = (...commits: string[]) =>
  graph(...commits).map(
    ({ lane, lines }) => `${lane}: ${lines.map(({ from, to, part }) => `${from}${SIGNS[part]}${to}`).join(" ")}`,
  );

it("draws a straight history in one lane", () => {
  expect(drawn("c b", "b a", "a")).toEqual(["0: 0v0", "0: 0^0 0v0", "0: 0^0"]);
});

it("opens a lane for the second parent and closes it where both meet", () => {
  expect(drawn("m b c", "b a", "c a", "a")).toEqual(["0: 0v0 0v1", "0: 0^0 1|1 0v0", "1: 0|0 1^1 1v1", "0: 0^0 1^0"]);
});

it("draws a merge of three", () => {
  expect(drawn("m a b c")).toEqual(["0: 0v0 0v1 0v2"]);
  expect(graph("m a b c")[0].width).toBe(3);
});

it("leads two branches to the commit they began at, and uses a free lane again", () => {
  expect(drawn("x a", "y a", "a", "z")).toEqual(["0: 0v0", "1: 0|0 1v1", "0: 0^0 1^0", "0: "]);
});

it("takes two beginnings of a history", () => {
  expect(drawn("b a", "a", "d c", "c")).toEqual(["0: 0v0", "0: 0^0", "0: 0v0", "0: 0^0"]);
});

it("lets the line of a parent that is not in the list go out at the end", () => {
  expect(drawn("c b", "d x")).toEqual(["0: 0v0", "1: 0|0 1v1"]);
});

it("moves nothing when more commits are read", () => {
  const all = ["m b c", "b a", "c a", "a z", "z"];
  expect(drawn(...all).slice(0, 3)).toEqual(drawn(...all.slice(0, 3)));
});

// The time it takes grows with the lanes, so none may stay behind.
it("needs few lanes for a long history of many branches", () => {
  const commits = Array.from({ length: 1000 }, (_, index) => ({
    hash: `${index}`,
    parents: index % 3 === 0 ? [`${index + 1}`, `${index + 7}`] : [`${index + 1}`],
  }));
  const rows = graphOf(commits);
  expect(rows).toHaveLength(1000);
  expect(Math.max(...rows.map(({ width }) => width))).toBeLessThan(8);
});
