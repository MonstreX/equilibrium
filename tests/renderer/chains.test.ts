import { expect, it } from "vitest";
import { folded } from "../../src/renderer/chains";
import type { SavedSession } from "../../src/shared/api";
import type { Chain } from "../../src/shared/session-choice";
import { withChains } from "../../src/shared/session-choice";
import type { Project, Tab } from "../../src/shared/types";

const sessions = ["a", "b", "c", "x"].map((sessionId) => ({ env: "win", sessionId }) as SavedSession);
const numbers = (all: SavedSession[]) => all.map(({ sessionId }) => sessionId);
const chain = (sessionId: string, ...before: string[]): Chain => ({
  sessionId,
  before: before.map((id) => ({ provider: "claude", sessionId: id })),
});

it("shows a chat with several agents as one entry", () => {
  const { shown, olderOf } = folded({ chains: [chain("c", "a", "b")], projects: [], tabs: [] }, sessions);
  expect(numbers(shown)).toEqual(["c", "x"]);
  expect(olderOf(shown[0]).map(({ sessionId }) => sessionId)).toEqual(["a", "b"]);
  expect(olderOf(shown[1])).toEqual([]);
});

it("shows the older parts again when the last one is gone", () => {
  const left = sessions.filter(({ sessionId }) => sessionId !== "c");
  expect(numbers(folded({ chains: [chain("c", "a", "b")], projects: [], tabs: [] }, left).shown)).toEqual([
    "a",
    "b",
    "x",
  ]);
});

it("knows also the chats that are open, and an agent that has come back", () => {
  const open = (more: object) => ({ kind: "chat", provider: "claude", ...more }) as Tab;
  const { before } = chain("", "a", "b", "a");
  const show = (tab: Tab) => numbers(folded({ chains: [], projects: [], tabs: [tab] }, sessions).shown);
  expect(show(open({ sessionId: "a", before: before.slice(0, 2) }))).toEqual(["a", "c", "x"]);
  // The next agent was only chosen, and has a number already.
  expect(show(open({ sessionId: "c", before: before.slice(0, 2), due: "unused" }))).toEqual(["b", "c", "x"]);
});

it("does not lose a chat that was closed once and has gone on with its first agent since", () => {
  const tab = { kind: "chat", provider: "claude", ...chain("a", "a", "b") } as unknown as Tab;
  expect(numbers(folded({ chains: [chain("b", "a")], projects: [], tabs: [tab] }, sessions).shown)).toEqual([
    "a",
    "c",
    "x",
  ]);
});

it("knows all parts of a chat for its deletion, also those that are not in the list", () => {
  const only = [{ env: "win", provider: "codex", sessionId: "c" } as SavedSession];
  const { olderOf } = folded({ chains: [chain("c", "a", "b")], projects: [], tabs: [] }, only);
  expect(olderOf(only[0])).toEqual([
    { env: "win", provider: "claude", sessionId: "a" },
    { env: "win", provider: "claude", sessionId: "b" },
  ]);
});

it("does not mix chats of two computers that have conversations with the same ids", () => {
  const all = ["win", "ssh:a"].flatMap((env) => ["x", "y"].map((sessionId) => ({ env, sessionId }) as SavedSession));
  const names = (list: { env: string; sessionId: string }[]) => list.map(({ env, sessionId }) => `${env} ${sessionId}`);
  const told = folded({ chains: [{ ...chain("x", "y"), server: "a" }], projects: [], tabs: [] }, all);
  expect(names(told.shown)).toEqual(["win x", "win y", "ssh:a x"]);
  expect(told.olderOf(all[0])).toEqual([]);
  expect(names(told.olderOf(all[2]))).toEqual(["ssh:a y"]);
  // The same for a chat that is open there.
  const tab = { kind: "chat", provider: "claude", projectId: "p", ...chain("x", "y") } as unknown as Tab;
  const projects = [{ id: "p", env: "ssh:a" }] as unknown as Project[];
  expect(names(folded({ chains: [], projects, tabs: [tab] }, all).shown)).toEqual(["win x", "win y", "ssh:a x"]);
});

it("replaces a chain by the one that has grown out of it", () => {
  const [short, long, other] = [chain("b", "a"), chain("c", "a", "b"), chain("x", "y")];
  expect(withChains([short, other], [long])).toEqual([long, other]);
  // The first agent has come back.
  expect(withChains([short], [chain("a", "a", "b")])).toEqual([chain("a", "a", "b")]);
});
