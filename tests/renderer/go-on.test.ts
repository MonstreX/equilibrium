import type { ChatItem } from "@shared/types";
import { expect, it } from "vitest";
import { isStoppedByLimit } from "../../src/renderer/chat/groups";

const said = { id: "u", type: "user", text: "build it" } as ChatItem;
const limit = { id: "l", type: "limit", resetsAt: 5 } as ChatItem;
const moved = { id: "a", type: "account", from: "one", to: "two", at: 1 } as ChatItem;
const handed = { id: "g", type: "agent", provider: "codex" } as ChatItem;
const notice = { id: "n", type: "notice", level: "info", text: "Compacted" } as ChatItem;

it("offers to go on after a limit and a move, until something is said again", () => {
  expect(isStoppedByLimit([said, limit, moved])).toBe(true);
  expect(isStoppedByLimit([said, limit, handed])).toBe(true);
  expect(isStoppedByLimit([said, limit, notice, moved, moved, notice])).toBe(true);
  expect(isStoppedByLimit([said, limit, moved, said])).toBe(false);
});

it("offers nothing without a limit or without a move", () => {
  expect(isStoppedByLimit([])).toBe(false);
  expect(isStoppedByLimit([said, moved])).toBe(false);
  expect(isStoppedByLimit([said, limit])).toBe(false);
  expect(isStoppedByLimit([said, limit, notice])).toBe(false);
});
