import { beforeEach, expect, it, vi } from "vitest";

const { invoke } = vi.hoisted(() => {
  const invoke = vi.fn(async (..._args: unknown[]): Promise<unknown> => ({ status: "ok" }));
  vi.stubGlobal("window", { ade: { invoke, on: () => undefined } });
  return { invoke };
});

import { goOnUnder } from "../../src/renderer/past";
import { useView } from "../../src/renderer/state";
import type { Account, AppState, Project, Tab } from "../../src/shared/types";

const account = (id: string, dir: string | null): Account => ({ id, name: id, dir, env: "win", provider: "claude" });
const [main, work] = [account("main", null), account("work", "x")];
const project = { id: "p", env: "win", accounts: {} } as unknown as Project;
const chat = { provider: "claude", sessionId: "s" } as const;

/** The conversation is open in this tab, or comes up in it. */
async function goOnIn(tab: object): Promise<string[]> {
  const open = { id: "t", projectId: "p", title: "PowerShell", shell: "powershell", ...tab } as unknown as Tab;
  const app = { accounts: [main, work], projects: [project], tabs: [open] } as unknown as AppState;
  useView.setState({ app });
  invoke.mockImplementation(async (method) => (method === "openChat" ? open : { status: "ok" }));
  await goOnUnder(project, work, chat);
  return invoke.mock.calls.map(([method]) => String(method));
}

beforeEach(() => vi.clearAllMocks());

it("changes the account only where the conversation is open under another one", async () => {
  const opened = ["shareAccount", "openChat"];
  expect(await goOnIn({ kind: "chat", provider: "claude", accountId: "work" })).toEqual(opened);
  invoke.mockClear();
  expect(await goOnIn({ kind: "chat", provider: "claude" })).toEqual([...opened, "chatSwitch"]);
  // An answer is not cut off without a word, and what waits in the queue goes along.
  expect(invoke.mock.lastCall?.at(-1)).toEqual({ later: true });
  invoke.mockClear();
  const agent = { provider: "claude", sessionId: "s" };
  expect(await goOnIn({ kind: "terminal", agent })).toEqual([...opened, "switchAccount"]);
});

it.each([
  ["the user has started the agent", { running: { provider: "claude", sessionId: "s" } }],
  [
    "the user has gone on with another conversation",
    { agent: { provider: "claude", sessionId: "s" }, running: { provider: "claude", sessionId: "other" } },
  ],
  ["the agent has ended", { agent: { provider: "claude", sessionId: "s" }, agentEnded: true }],
  ["another project has it", { projectId: "other", agent: { provider: "claude", sessionId: "s" } }],
])("says that the account cannot be changed in a terminal where %s", async (_, tab) => {
  await expect(goOnIn({ kind: "terminal", ...tab })).rejects.toThrow("“PowerShell”");
  expect(invoke.mock.calls.map(([method]) => method)).not.toContain("switchAccount");
});
