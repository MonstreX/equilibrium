import { beforeEach, expect, it, vi } from "vitest";
import type { AppState } from "../../src/shared/types";

const invoke = vi.hoisted(() => {
  const invoke = vi.fn(async (..._args: unknown[]): Promise<unknown> => undefined);
  vi.stubGlobal("window", {
    ...{ ade: { invoke, on: () => undefined }, matchMedia: () => ({ matches: true }) },
    ...{ setTimeout: () => 1, clearTimeout: () => undefined },
  });
  return invoke;
});

import { wayDuringWork } from "../../src/renderer/chat/ComposerParts";
import { withQuote } from "../../src/renderer/chat/Quote";
import { exchangeShelf } from "../../src/renderer/chat/Shelf";
import { sentIn, stepIn } from "../../src/renderer/chat/sent";
import { draftOf, isUnused, setDraft, useChats } from "../../src/renderer/chat/store";
import { useView } from "../../src/renderer/state";

const shelve = (shelf?: string) =>
  useView.setState({ app: { projects: [], tabs: [{ id: "c", kind: "chat", shelf }] } as unknown as AppState });
const shelved = () => invoke.mock.calls.filter(([method]) => method === "chatShelf").map(([, , text]) => text);

beforeEach(() => {
  invoke.mockReset().mockResolvedValue(undefined);
  useChats.setState({ chats: { c: { info: {}, items: [] } } as never, drafts: {} });
  shelve();
});

it("walks through what the user has sent, and leaves the arrows to every other text", () => {
  const said = (id: string, text: string) => ({ id, type: "user", text }) as const;
  const items = [
    said("1", "one"),
    { id: "2", type: "text", text: "answer" } as const,
    said("3", "two"),
    said("4", "two"),
  ];
  const all = sentIn([...items, said("5", " ")]);
  expect(all).toEqual(["one", "two"]);
  expect(stepIn(all, null, "", "ArrowUp")).toBe(1);
  expect(stepIn(all, 1, "two", "ArrowUp")).toBe(0);
  expect(stepIn(all, 0, "one", "ArrowUp")).toBeNull();
  expect(stepIn(all, 0, "one", "ArrowDown")).toBe(1);
  // Behind the last one is the empty field.
  expect(stepIn(all, 1, "two", "ArrowDown")).toBe(2);
  expect(stepIn(all, null, "", "ArrowDown")).toBeNull();
  expect(stepIn(all, null, "typed", "ArrowUp")).toBeNull();
  // It was changed since.
  expect(stepIn(all, 1, "two!", "ArrowUp")).toBeNull();
  expect(stepIn([], null, "", "ArrowUp")).toBeNull();
});

it("quotes every line behind what is in the field", () => {
  expect(withQuote("", " a\r\n\nb \n")).toBe("> a\n>\n> b\n\n");
  expect(withQuote("Look:\n", "a")).toBe("Look:\n\n> a\n\n");
});

it("exchanges the text in the field with the one put aside", async () => {
  await exchangeShelf("c");
  expect(shelved()).toEqual([]);
  setDraft("c", { text: "first" });
  await exchangeShelf("c");
  expect([shelved(), draftOf("c").text]).toEqual([["first"], ""]);
  shelve("first");
  expect(isUnused("c")).toBe(false);
  setDraft("c", { text: "second" });
  await exchangeShelf("c");
  expect([shelved(), draftOf("c").text]).toEqual([["first", "second"], "first"]);
  shelve("second");
  setDraft("c", { text: "" });
  await exchangeShelf("c");
  expect([shelved(), draftOf("c").text]).toEqual([["first", "second", ""], "second"]);
});

it("puts a text aside once, however often the button is pressed", async () => {
  setDraft("c", { text: "a long thought" });
  invoke.mockImplementation(async (method, _tab, text) => {
    await new Promise((done) => setTimeout(done, 5));
    if (method === "chatShelf") shelve(text as string);
  });
  await Promise.all([exchangeShelf("c"), exchangeShelf("c")]);
  expect([shelved(), draftOf("c").text]).toEqual([["a long thought"], ""]);
  // The next one is an exchange of its own.
  await exchangeShelf("c");
  expect([shelved(), draftOf("c").text]).toEqual([["a long thought", ""], "a long thought"]);
});

it("says that a message waits if another one goes on after the answer", () => {
  expect(wayDuringWork("claude", "on", true, false)).toEqual({ joins: true, reason: undefined });
  const forNext = "It is for the one that goes on after this answer";
  expect(wayDuringWork("claude", "on", true, true)).toEqual({ joins: false, reason: forNext });
  const onlyQueue = "This agent takes messages only after its answer";
  expect(wayDuringWork("opencode", "on", true, false)).toEqual({ joins: false, reason: onlyQueue });
  expect(wayDuringWork("claude", "on", false, false)).toEqual({ joins: false, reason: undefined });
  const commandWaits = "Commands wait for the end of the answer";
  expect(wayDuringWork("codex", "/tidy now", true, false)).toEqual({ joins: false, reason: commandWaits });
});

it("loses nothing that is typed while a text is being put aside, and nothing if that fails", async () => {
  shelve("old");
  setDraft("c", { text: "typed" });
  invoke.mockImplementation(async (method, _tab, text) => {
    if (method === "chatShelf" && text === "typed") setDraft("c", { text: "typed more" });
  });
  await exchangeShelf("c");
  expect([shelved(), draftOf("c").text]).toEqual([["typed", "old"], "typed more"]);
  invoke.mockRejectedValue(new Error("gone"));
  await expect(exchangeShelf("c")).rejects.toThrow("gone");
  expect(draftOf("c").text).toBe("typed more");
});
