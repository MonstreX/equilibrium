import { describe, expect, it } from "vitest";
import { allowedMove, movesFor, moveTo, nearestPlace, type Place, placeAfter } from "../../src/renderer/order";
import { splitPath } from "../../src/renderer/paths";
import { inOrder, tabsInOrder } from "../../src/shared/order";

/** Three elements of different sizes with a gap of 10: 0–100, 110–160, 170–370. */
const places: Place[] = [
  { start: 0, size: 100 },
  { start: 110, size: 50 },
  { start: 170, size: 200 },
];

describe("dragging in a list", () => {
  it("passes a neighbour when the edge reaches its middle", () => {
    expect(placeAfter(places, 0, 34)).toBe(0);
    expect(placeAfter(places, 0, 35)).toBe(1);
    expect(placeAfter(places, 0, 169)).toBe(1);
    expect(placeAfter(places, 0, 170)).toBe(2);
    expect(placeAfter(places, 2, -34)).toBe(2);
    expect(placeAfter(places, 2, -35)).toBe(1);
    expect(placeAfter(places, 2, -120)).toBe(0);
    expect(placeAfter(places, 1, 0)).toBe(1);
  });

  it("takes the first or the last place however far the pointer goes", () => {
    expect(allowedMove(places, 1, 5000)).toBe(210);
    expect(allowedMove(places, 1, -5000)).toBe(-110);
    expect(placeAfter(places, 1, allowedMove(places, 1, 5000))).toBe(2);
    expect(placeAfter(places, 1, allowedMove(places, 1, -5000))).toBe(0);
    expect(placeAfter(places, 0, allowedMove(places, 0, 5000))).toBe(2);
    expect(placeAfter(places, 2, allowedMove(places, 2, -5000))).toBe(0);
  });

  it("moves everything exactly to where the new order puts it", () => {
    for (const from of [0, 1, 2]) {
      for (const to of [0, 1, 2]) {
        const moves = movesFor(places, from, to);
        const order = moveTo(["0", "1", "2"], String(from), String(to)).map(Number);
        let start = 0;
        for (const index of order) {
          expect(places[index].start + moves[index], `${from} to ${to}, element ${index}`).toBe(start);
          start += places[index].size + 10;
        }
      }
    }
  });

  it("goes to the nearest place among rows of different heights, and not before the first one allowed", () => {
    // Down: the last one begins where this one would stand, the others having moved up.
    expect(nearestPlace(places, 0, 29, 0)).toBe(0);
    expect(nearestPlace(places, 0, 31, 0)).toBe(1);
    expect(nearestPlace(places, 0, 500, 0)).toBe(2);
    expect(nearestPlace(places, 2, -29, 0)).toBe(2);
    expect(nearestPlace(places, 2, -31, 0)).toBe(1);
    expect(nearestPlace(places, 2, -500, 0)).toBe(0);
    expect(nearestPlace(places, 2, -500, 1)).toBe(1);
    expect(allowedMove(places, 2, -500, 1)).toBe(-60);
  });

  it("knows a list with one element", () => {
    const [only] = places;
    expect(allowedMove([only], 0, 50)).toBe(0);
    expect(placeAfter([only], 0, 0)).toBe(0);
    expect(movesFor([only], 0, 0)).toEqual([0]);
  });
});

describe("the new order", () => {
  it("keeps what is not named at the end", () => {
    const items = [{ id: "a" }, { id: "new" }, { id: "b" }];
    expect(inOrder(items, ["b", "a", "gone"]).map(({ id }) => id)).toEqual(["b", "a", "new"]);
  });

  it("changes only the tabs of the project", () => {
    const tabs = ["a1", "b1", "a2", "b2"].map((id) => ({ id, projectId: id[0] }));
    const result = tabsInOrder(tabs, "a", ["a2", "b2", "a1", "b1"]).map(({ id }) => id);
    expect(result.filter((id) => id.startsWith("a"))).toEqual(["a2", "a1"]);
    expect(result.filter((id) => id.startsWith("b"))).toEqual(["b1", "b2"]);
  });
});

describe("splitPath", () => {
  it("leaves the folder itself for the end", () => {
    expect(splitPath("/home/me/projects/awe")).toEqual(["/home/me/projects", "/awe"]);
    expect(splitPath("E:\\dev\\app")).toEqual(["E:\\dev", "\\app"]);
    expect(splitPath("E:\\")).toEqual(["E:", "\\"]);
    // The dots belong to the first part, so it must not be too short for them.
    expect(splitPath("E:\\telegram-bot")).toEqual(["E:\\teleg", "ram-bot"]);
    expect(splitPath("/srv/shop")).toEqual(["/srv/sho", "p"]);
  });

  it("cuts a long name, so that its end can be seen", () => {
    const [start, end] = splitPath("/a/a-very-long-name-of-a-folder");
    expect(start + end).toBe("/a/a-very-long-name-of-a-folder");
    expect(end).toHaveLength(20);
  });
});
