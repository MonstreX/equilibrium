import { expect, it } from "vitest";
import { markable } from "../../src/renderer/marks/flatten";
import {
  drawnTo,
  isDrawn,
  type Mark,
  NO_MARKS,
  nextNumber,
  pathOf,
  put,
  redo,
  shownScale,
  undo,
} from "../../src/renderer/marks/shapes";

const from = { x: 10, y: 10 };
const mark = (tool: Mark["tool"], text?: string): Mark => ({ id: "", tool, colour: "red", points: [from, from], text });

it("takes marks back and brings them again, until something else is drawn", () => {
  const two = put(put(NO_MARKS, mark("number", "1")), mark("arrow"));
  const one = undo(two);
  expect(one.done).toEqual([mark("number", "1")]);
  expect(redo(one)).toEqual(two);
  expect(undo(NO_MARKS)).toEqual(NO_MARKS);
  expect(redo(NO_MARKS)).toEqual(NO_MARKS);
  expect(put(one, mark("frame")).undone).toEqual([]);
});

it("counts only the numbers that are there", () => {
  expect(nextNumber(NO_MARKS)).toBe("1");
  const two = put(put(put(NO_MARKS, mark("number", "1")), mark("arrow")), mark("number", "2"));
  expect(nextNumber(two)).toBe("3");
  expect(nextNumber(undo(two))).toBe("2");
});

it("draws to the pointer, the pen along its whole way, and nothing for a click", () => {
  const far = { x: 110, y: 10 };
  const arrow = drawnTo(drawnTo(mark("arrow"), { x: 50, y: 50 }), far);
  expect(arrow.points).toEqual([from, far]);
  expect(pathOf(arrow, 1)).toMatch(/^M10\.0 10\.0L110\.0 10\.0M97\.7 3\.3L110\.0 10\.0L97\.7 16\.7$/);
  expect(isDrawn(arrow, 1)).toBe(true);
  expect(isDrawn(drawnTo(mark("frame"), { x: 14, y: 10 }), 1)).toBe(false);
  // Four dots of a picture that is shown twice as large are eight on the screen.
  expect(isDrawn(drawnTo(mark("frame"), { x: 14, y: 10 }), 0.5)).toBe(true);
  expect(isDrawn(mark("pen"), 1)).toBe(false);
  expect(drawnTo(drawnTo(mark("pen"), far), from).points).toHaveLength(4);
});

it("shows a picture as it is, a large one smaller and a small one larger", () => {
  const room = { width: 1000, height: 700 };
  expect(shownScale({ width: 800, height: 600 }, room)).toBe(1);
  expect(shownScale({ width: 4000, height: 1000 }, room)).toBe(0.25);
  expect(shownScale({ width: 200, height: 100 }, room)).toBe(3);
  expect(shownScale({ width: 20, height: 10 }, room)).toBe(4);
});

it("marks only pictures that stand still", () => {
  expect(markable("data:image/png;base64,AAAA")).toEqual({ mediaType: "image/png", base64: "AAAA" });
  expect(markable("data:image/jpeg;base64,AA==")?.mediaType).toBe("image/jpeg");
  for (const other of ["data:image/gif;base64,AAAA", "data:image/webp;base64,AAAA", "https://a.example/b.png"]) {
    expect(markable(other)).toBeNull();
  }
});
