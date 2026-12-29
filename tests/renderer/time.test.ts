import { expect, it } from "vitest";
import { groupRuns } from "../../src/renderer/chat/groups";
import { daysOf } from "../../src/renderer/chat/time";
import type { ChatItem } from "../../src/shared/types";

const on = (day: number, hour: number) => new Date(2026, 2, day, hour).getTime();
const text = (id: string, at?: number): ChatItem => ({ id, type: "text", text: id, at });
const tool = (id: string, at?: number): ChatItem => ({
  ...{ id, type: "tool", name: "Bash", input: {}, status: "done", at },
});
const days = (...items: ChatItem[]) => [...daysOf(groupRuns(items, false))];

it("begins a day with the first thing said on it", () => {
  const [first, second] = [on(2, 23), on(3, 0)];
  expect(days(text("a", first), text("b", first + 60_000), text("c", second), text("d", on(3, 12)))).toEqual([
    ["a", first],
    ["c", second],
  ]);
});

it("takes the time of a run of actions, and leaves out what has none", () => {
  const [first, second] = [on(2, 12), on(3, 12)];
  expect(days(text("a"), text("b", first), tool("x"), tool("y", second), text("c", second))).toEqual([
    ["b", first],
    ["x", second],
  ]);
  expect(days(text("a"), tool("x"))).toEqual([]);
});
