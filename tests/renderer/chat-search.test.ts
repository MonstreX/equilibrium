import { expect, it } from "vitest";
import { matchesIn, type Piece } from "../../src/renderer/chat/search";

const pieces = (...all: [text: string, block: string][]): Piece[] => all.map(([text, block]) => ({ text, block }));
/** The found text, piece by piece. */
const found = (all: Piece[], wanted: string) =>
  matchesIn(all, wanted).map(({ from, to }) =>
    all
      .slice(from.piece, to.piece + 1)
      .map(({ text }, index) =>
        text.slice(index === 0 ? from.offset : 0, from.piece + index === to.piece ? to.offset : undefined),
      ),
  );

it("finds text in any case, also over several pieces of a paragraph", () => {
  const text = pieces(["The ", "p"], ["Quick", "p"], ["", "p"], [" brown fox, quick", "p"]);
  expect(found(text, "quick")).toEqual([["Quick"], ["quick"]]);
  expect(found(text, "e quick b")).toEqual([["e ", "Quick", "", " b"]]);
  expect(matchesIn(text, "quick")[0]).toEqual({ from: { piece: 1, offset: 0 }, to: { piece: 1, offset: 5 } });
});

it("does not make a word of the end of one paragraph and the start of the next", () => {
  const text = pieces(["one", "a"], ["two", "b"]);
  expect(found(text, "onetwo")).toEqual([]);
  expect(found(text, "one two")).toEqual([]);
  expect(found(text, "two")).toEqual([["two"]]);
});

it("takes a new line and a wide space inside of a paragraph for a space", () => {
  expect(found(pieces(["one\ntwo\u00a0three", "a"]), "one two three")).toEqual([["one\ntwo\u00a0three"]]);
});

it("takes signs of patterns as they are, and nothing for nothing", () => {
  expect(found(pieces(["a.b a+b (a.b)", "a"]), "(a.b)")).toEqual([["(a.b)"]]);
  expect(matchesIn(pieces(["text", "a"]), "")).toEqual([]);
  expect(matchesIn([], "text")).toEqual([]);
});
