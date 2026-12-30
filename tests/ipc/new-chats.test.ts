import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Chats } from "../../src/main/chat/chats";
import type { AgentWatch } from "../../src/main/ipc/agent-watch";
import { ChatDesk } from "../../src/main/ipc/chats";
import { Store } from "../../src/main/store";
import type { Terminals } from "../../src/main/terminal/terminals";
import { setLanguage } from "../../src/shared/texts";

let root: string;
let store: Store;
let desk: ReturnType<ChatDesk["handlers"]>;

beforeEach(() => {
  setLanguage("en");
  root = mkdtempSync(join(tmpdir(), "ade-chats-"));
  store = new Store(root, () => undefined);
  store.state.projects.push({
    ...{ id: "p", name: "p", path: root, env: "win", color: "#000000", provider: "claude" },
    ...{ accounts: {}, commands: [], allowedSites: [] },
  });
  const names = { claude: "Claude", codex: "Codex" };
  const chats = {
    provider: (id: "claude" | "codex") => ({ name: names[id] }),
    states: () => ({}),
    close: async () => undefined,
  };
  desk = new ChatDesk(
    store,
    chats as unknown as Chats,
    { runFirstCommand: vi.fn() } as unknown as Terminals,
    {} as AgentWatch,
    { ownAccount: (_project, wanted) => wanted },
    vi.fn(),
    { bringBack },
  ).handlers();
});
afterEach(() => {
  store.flush();
  rmSync(root, { recursive: true, force: true });
});

const bringBack = vi.fn(async (_projectId: string) => undefined);

it("gives new chats the permissions of the settings, those of each agent", async () => {
  expect(await desk.openChat("p", {})).toMatchObject({ provider: "claude", permissionMode: undefined });
  Object.assign(store.state.settings, { claudeMode: "plan", codexMode: "readOnly" });
  expect(await desk.openChat("p", {})).toMatchObject({ permissionMode: "plan" });
  expect(await desk.openChat("p", { provider: "codex" })).toMatchObject({ permissionMode: "readOnly" });
  // An open chat keeps what it has.
  expect(store.state.tabs[0]).toMatchObject({ permissionMode: undefined });
});

it("moves to a terminal under the account the chat has waited for", async () => {
  store.state.accounts.push({ id: "work", provider: "claude", env: "win", name: "Work", dir: "w" });
  const { id } = await desk.openChat("p", { sessionId: "three" });
  Object.assign(store.tab(id), { switchTo: { provider: "claude", accountId: "work" } });
  expect(await desk.chatToTerminal(id)).toMatchObject({ kind: "terminal", accountId: "work" });
});

it("marks a title that comes from a conversation, also when the tab becomes a terminal", async () => {
  const own = await desk.openChat("p", { sessionId: "one", title: "Untitled" });
  const given = await desk.openChat("p", { sessionId: "two" });
  expect([own, given]).toMatchObject([{ title: "Untitled", titled: true }, { title: "Claude chat" }]);
  expect(given).not.toHaveProperty("titled");
  expect(await desk.chatToTerminal(own.id)).toMatchObject({ kind: "terminal", title: "Untitled", titled: true });
  Object.assign(store.tab(given.id), { renamed: true });
  expect(await desk.chatToTerminal(given.id)).toMatchObject({ kind: "terminal", renamed: true });
});
