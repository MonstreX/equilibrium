import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import type { Chats } from "../../src/main/chat/chats";
import type { AgentWatch } from "../../src/main/ipc/agent-watch";
import { ChatDesk } from "../../src/main/ipc/chats";
import { Store } from "../../src/main/store";
import type { Terminals } from "../../src/main/terminal/terminals";

const bringBack = vi.fn(async (_projectId: string) => undefined);

it("does not open one conversation in two chats, nor one of an agent that does not run", async () => {
  const root = mkdtempSync(join(tmpdir(), "ade-chats-"));
  const store = new Store(root, () => undefined);
  store.state.projects.push({
    ...{ id: "p", name: "p", path: root, env: "win", color: "#000000", provider: "claude" },
    ...{ accounts: {}, commands: [], allowedSites: [] },
  });
  store.state.tabs.push(
    { id: "c", projectId: "p", kind: "chat", title: "First", provider: "claude", sessionId: "one" },
    {
      ...{ id: "t", projectId: "p", kind: "terminal", title: "t", shell: "powershell" },
      agent: { provider: "claude", sessionId: "two" },
    },
  );
  const close = vi.fn(async () => undefined);
  const look = vi.fn(async () => {
    const tab = store.tab("t");
    // The user has gone to the other conversation inside the agent.
    if (tab.kind === "terminal" && tab.agent) tab.agent.sessionId = "one";
    return true;
  });
  const running = vi.fn((): { provider: "claude" | "codex" } => ({ provider: "claude" }));
  const agents = { look, running } as unknown as AgentWatch;
  const desk = new ChatDesk(
    store,
    {} as Chats,
    { close } as unknown as Terminals,
    agents,
    {
      ownAccount: () => undefined,
    },
    vi.fn(),
    { bringBack },
  );
  await expect(desk.handlers().terminalToChat("t")).rejects.toThrow("“First”");
  // The user has ended Claude and started Codex, which may have no conversation yet.
  running.mockReturnValue({ provider: "codex" });
  await expect(desk.handlers().terminalToChat("t")).rejects.toThrow("Codex is running in it now");
  expect(close).not.toHaveBeenCalled();
  expect(store.state.tabs.map(({ kind }) => kind)).toEqual(["chat", "terminal"]);
  store.flush();
  rmSync(root, { recursive: true, force: true });
});

it("changes the conversation of a chat in its place, but not while the agent answers", async () => {
  const root = mkdtempSync(join(tmpdir(), "ade-chats-"));
  const store = new Store(root, () => undefined);
  store.state.projects.push({
    ...{ id: "p", name: "p", path: root, env: "win", color: "#000000", provider: "claude" },
    ...{ accounts: {}, commands: [], allowedSites: [] },
  });
  for (const id of ["a", "b", "c"]) {
    store.state.tabs.push({ id, projectId: "p", kind: "chat", title: id, provider: "claude", sessionId: `${id}-talk` });
  }
  store.state.activeTabs.p = "b";
  const states: Record<string, string> = { b: "working" };
  const close = vi.fn(async () => undefined);
  const tell = vi.fn();
  const chats = { states: () => states, close, provider: () => ({ name: "Claude" }) } as unknown as Chats;
  const desk = new ChatDesk(store, chats, {} as Terminals, {} as AgentWatch, { ownAccount: () => undefined }, tell, {
    bringBack,
  });
  const { openChat } = desk.handlers();
  const past = { sessionId: "past", title: "Past", insteadOf: "b" };
  const ids = () => store.state.tabs.map(({ id }) => id);

  await expect(openChat("p", past)).rejects.toThrow("still answering");
  states.b = "background";
  await expect(openChat("p", past)).rejects.toThrow("works in the background");
  states.b = "idle";
  const chat = store.tab("b");
  if (chat.kind === "chat") chat.waiting = [{ id: "m", text: "not taken yet" }];
  await expect(openChat("p", past)).rejects.toThrow("still answering");
  expect(ids()).toEqual(["a", "b", "c"]);
  if (chat.kind === "chat") Object.assign(chat, { waiting: undefined, draft: "not sent yet" });

  // The conversation of the chat itself, and one that is open in another tab: nothing is closed.
  expect((await openChat("p", { ...past, sessionId: "b-talk" })).id).toBe("b");
  expect((await openChat("p", { ...past, sessionId: "c-talk" })).id).toBe("c");
  // Its project may be put aside.
  expect(bringBack).toHaveBeenLastCalledWith("p");
  expect(close).not.toHaveBeenCalled();

  // The agent may take seconds to end: the text is in the new tab at once.
  close.mockImplementationOnce(async () => {
    expect(store.state.tabs[1]).toMatchObject({ sessionId: "past", draft: "not sent yet" });
  });
  const opened = await openChat("p", past);
  expect(ids()).toEqual(["a", opened.id, "c"]);
  expect(store.state.activeTabs.p).toBe(opened.id);
  expect(close.mock.calls).toEqual([["b"]]);
  expect(tell).not.toHaveBeenCalled();

  // The window has to learn about the new tab: it still holds the pictures for it.
  close.mockRejectedValueOnce(new Error("wsl.exe: timeout"));
  const next = await openChat("p", { sessionId: "older", title: "Older", insteadOf: opened.id });
  expect(ids()).toEqual(["a", next.id, "c"]);
  expect(tell.mock.calls).toEqual([["The agent of the previous conversation did not end. wsl.exe: timeout"]]);
  store.flush();
  rmSync(root, { recursive: true, force: true });
});

it("moves a conversation into a chat without calling the user back from another project", async () => {
  const root = mkdtempSync(join(tmpdir(), "ade-chats-"));
  const store = new Store(root, () => undefined);
  for (const id of ["p", "other"]) {
    store.state.projects.push({
      ...{ id, name: id, path: root, env: "win", color: "#000000", provider: "claude" },
      ...{ accounts: {}, commands: [], allowedSites: [] },
    });
  }
  store.state.tabs.push({
    ...{ id: "t", projectId: "p", kind: "terminal", title: "t", shell: "powershell" },
    agent: { provider: "claude", sessionId: "one" },
  });
  store.state.activeTabs.p = "t";
  store.state.activeProjectId = "p";
  // The user goes to the other project while the agent ends.
  const close = vi.fn(async () => {
    store.state.activeProjectId = "other";
  });
  const agents = { look: async () => true, running: () => ({ provider: "claude" }) } as unknown as AgentWatch;
  const desk = new ChatDesk(
    store,
    {} as Chats,
    { close } as unknown as Terminals,
    agents,
    {
      ownAccount: () => undefined,
    },
    vi.fn(),
    { bringBack },
  );
  const chat = await desk.handlers().terminalToChat("t");
  expect(chat).toMatchObject({ kind: "chat", sessionId: "one" });
  expect(store.state.activeProjectId).toBe("other");
  expect(store.state.activeTabs.p).toBe(chat.id);
  store.flush();
  rmSync(root, { recursive: true, force: true });
});
