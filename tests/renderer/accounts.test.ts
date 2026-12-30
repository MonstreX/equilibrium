import { beforeEach, expect, it, vi } from "vitest";

const { invoke } = vi.hoisted(() => {
  const invoke = vi.fn(async (..._args: unknown[]): Promise<unknown> => ({ status: "ok" }));
  vi.stubGlobal("window", { ade: { invoke, on: () => undefined } });
  return { invoke };
});

import { changeSign, openUnder, startAccount, wasIn, whatItGets } from "../../src/renderer/accounts";
import { useView } from "../../src/renderer/state";
import type { Account, AppState, ChatTab, Project } from "../../src/shared/types";

const account = (id: string, dir: string | null): Account => ({ id, name: id, dir, env: "win", provider: "claude" });
const project = { id: "p", env: "win", accounts: {} } as unknown as Project;
const [main, work] = [account("main", null), account("work", "x")];
const appWith = (...accounts: Account[]) => ({ accounts, projects: [project], tabs: [] }) as unknown as AppState;
const open = vi.fn();

beforeEach(() => vi.clearAllMocks());

it("starts under the usual account, and without it under the first one of the list", () => {
  expect(startAccount(appWith(work, main), project, "claude")).toBe(main);
  expect(startAccount(appWith(work), project, "claude")).toBe(work);
  expect(startAccount(appWith(work), project, "codex")).toBeUndefined();
});

it("knows whether an agent has a part of the chat, and says what it gets", () => {
  const chat = (more: object) => ({ kind: "chat", provider: "codex", sessionId: "c", ...more }) as unknown as ChatTab;
  const part = { provider: "claude", sessionId: "s" };
  expect(wasIn(chat({}), "codex")).toBe(true);
  expect(wasIn(chat({}), "claude")).toBe(false);
  expect(whatItGets(chat({}), "claude")).toContain("Claude has not been in this chat yet");
  expect(wasIn(chat({ before: [part] }), "claude")).toBe(true);
  expect(whatItGets(chat({ before: [part] }), "claude")).toContain("goes on with its own part");
  // It was only chosen then, and has never got what was said.
  expect(wasIn(chat({ before: [{ ...part, due: "unused" }] }), "claude")).toBe(false);
});

it("shows a new sign of an account before the core has answered", () => {
  useView.setState({ app: appWith(main, work) });
  invoke.mockReturnValueOnce(new Promise(() => undefined));
  changeSign("work", { color: "#123456" });
  expect(useView.getState().app?.accounts).toEqual([main, { ...work, color: "#123456" }]);
  expect(invoke.mock.calls).toEqual([["updateAccount", "work", { color: "#123456" }]]);
});

it("makes the conversations common only for another account than the usual one", async () => {
  useView.setState({ app: appWith(main, work) });
  await openUnder(project, undefined, open);
  await openUnder(project, main, open);
  expect(open).toHaveBeenCalledTimes(2);
  expect(invoke).not.toHaveBeenCalled();
  await openUnder(project, work, open);
  expect(open).toHaveBeenCalledTimes(3);
  expect(invoke.mock.calls).toEqual([["shareAccount", "p", "work", {}]]);
});
