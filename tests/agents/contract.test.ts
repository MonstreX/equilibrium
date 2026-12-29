import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { accountsOf, agentWith, moduleOf, statusTellers } from "../../src/main/agents";
import { saidTo } from "../../src/main/agents/said";
import { firstCommand } from "../../src/main/ipc/agent-commands";
import { schemas } from "../../src/main/ipc/schemas";
import { Store } from "../../src/main/store";
import {
  aboutAgent,
  agentsOn,
  agentsWithAccounts,
  FIRST_AGENT,
  isAgent,
  PROVIDERS,
  type ProviderId,
  profileOf,
  setOwnAgents,
  usualAgent,
} from "../../src/shared/agents";
import { DEFAULT_SETTINGS } from "../../src/shared/defaults";
import { inEveryLanguage } from "../../src/shared/texts";
import { namesOfModes } from "../../src/shared/texts/names";
import type { TerminalTab } from "../../src/shared/types";

vi.mock("../../src/main/env/run", async (original) => ({
  ...(await original<object>()),
  homeOf: async () => "C:\\none",
}));

describe.each(PROVIDERS)("the agent %s", (id) => {
  const about = aboutAgent(id);
  const { terminal, chat, accounts } = moduleOf(id);

  it("is described as its module works", () => {
    expect([chat.name, chat.modes]).toEqual([about.name, about.modes]);
    expect(accounts !== undefined).toBe(about.profile !== undefined);
    // A setting for a mode is only there if the app knows the modes, and it says nothing at first.
    expect(about.modeSetting !== undefined).toBe(about.modes.length > 0);
    if (about.modeSetting) expect(DEFAULT_SETTINGS[about.modeSetting]).toBe("");
    expect(saidTo(id)(Buffer.from("{}"))).toBeUndefined();
    expect(namesOfModes(id)).toEqual(expect.objectContaining({}));
    expect(Object.keys(namesOfModes(id))).toEqual(about.modes);
  });

  it("begins and goes on in a terminal", () => {
    expect(terminal.login).toMatch(/login$/);
    expect(terminal.resume("the-number").includes("the-number")).toBe(about.resumesInTerminal);
    expect(terminal.start("win", "the-number")?.includes("the-number")).toBe(about.takesNumber);
    // Without a number an agent that takes one cannot begin a conversation the tab knows.
    expect(terminal.start("win") === undefined).toBe(about.takesNumber);
  });
});

const cannotRename = PROVIDERS.filter((id) => !aboutAgent(id).keeps.includes("rename"));
it.each(cannotRename)("%s refuses in words what it cannot do with its conversations", async (id) => {
  const { rename, archive } = moduleOf(id).chat.sessions;
  await expect(rename("win", "s", "x")).rejects.toThrow(aboutAgent(id).name);
  await expect(archive("win", "s", true)).rejects.toThrow(aboutAgent(id).name);
});

describe.each(agentsWithAccounts())("the accounts of %s", (id) => {
  const about = aboutAgent(id);
  const accounts = accountsOf(id);

  it("are in the folder that is described", async () => {
    expect(await accounts.main("win")).toBe(`C:\\none\\${profileOf(id).folder}`);
  });

  it("have a name for each mode of the agent in every language", () => {
    const names = inEveryLanguage((texts) => Object.keys(texts.modes[id as keyof typeof texts.modes]).join());
    for (const modes of names) expect(modes.split(",")).toEqual(about.modes);
  });

  it("make the conversations of a profile common with the main one", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "ade-agents-")));
    try {
      const [main, profile] = [join(root, "main"), join(root, "second")];
      const share = { env: "win" as const, main, profile, projectPath: join(root, "project") };
      expect(await accounts.share(share)).toEqual({ status: "ok" });
      expect(await accounts.share(share)).toEqual({ status: "ok" });
      const [folder, ...others] = readdirSync(main, { recursive: true, encoding: "utf8" }).sort().reverse();
      writeFileSync(join(main, folder, "a.jsonl"), "said");
      expect(readFileSync(join(profile, folder, "a.jsonl"), "utf8")).toBe("said");
      expect(others).toHaveLength(about.shares === "project" ? 1 : 0);
    } finally {
      rmSync(root, { recursive: true });
    }
  });
});

it("finds the parts only some of the agents have", () => {
  expect(agentWith("records").part).toBe(moduleOf(agentWith("records").id).terminal.records);
  expect(agentWith("findShown").part).toBe(moduleOf(agentWith("findShown").id).terminal.findShown);
  expect(statusTellers().map(({ provider }) => isAgent(provider))).not.toContain(false);
  expect(() => accountsOf("opencode")).toThrow("OpenCode");
  expect(() => profileOf("opencode")).toThrow("OpenCode");
});

it("offers only the agents that are switched on", () => {
  const [first, second] = PROVIDERS;
  const project = { provider: second };
  expect(agentsOn({ agentsOff: [second] })).not.toContain(second);
  expect(usualAgent(project, { agentsOff: [] })).toBe(second);
  expect(usualAgent(project, { agentsOff: [second] })).toBe(first);
  // Nothing is left to choose from.
  expect(usualAgent(project, { agentsOff: [...PROVIDERS] })).toBe(second);
});

describe("an agent the user has added", () => {
  const id = "own:3f0c1a52-6a0e-4d6b-9f0e-0f2b7f5f7c11" as const;
  const mine = { id, name: "Mine", command: "mine --acp" };
  afterEach(() => setOwnAgents([]));

  it("is an agent as the others until it is removed, and then keeps only its number", () => {
    setOwnAgents([mine]);
    expect(isAgent(id)).toBe(true);
    expect(agentsOn({ agentsOff: [] })).toEqual([...PROVIDERS, id]);
    expect(aboutAgent(id)).toMatchObject({ name: "Mine", modes: [], resumesInTerminal: false });
    expect(moduleOf(id).terminal.start("win")).toBe("mine");
    setOwnAgents([]);
    expect(isAgent(id)).toBe(false);
    expect(aboutAgent(id)).toMatchObject({ name: id, keeps: [] });
    expect(() => moduleOf(id)).toThrow("removed from the settings");
  });

  it("gives its conversations numbers of its own form, but those of a profile name files", () => {
    setOwnAgents([mine]);
    const isTaken = (provider: string, sessionId: string) =>
      schemas.deleteSession.safeParse([{ env: "win", provider, sessionId }]).success;
    const uuid = id.slice("own:".length);
    expect([isTaken(id, "ses_1a.b"), isTaken("opencode", "ses_1"), isTaken(id, uuid)]).toEqual([true, true, true]);
    expect([isTaken(id, "../a"), isTaken(id, "a b"), isTaken(id, "--help"), isTaken(id, "")]).not.toContain(true);
    expect([isTaken("claude", uuid), isTaken("claude", "ses_1"), isTaken("codex", "ses_1")]).toEqual([
      true,
      false,
      false,
    ]);
    const opens = (provider?: string) => schemas.openChat.safeParse(["p", { provider, sessionId: "ses_1" }]).success;
    expect([opens(id), opens("claude"), opens()]).toEqual([true, false, false]);
  });

  it("has modes and levels with names of its own", () => {
    const isTaken = (options: object) => schemas.chatConfigure.safeParse(["t", options]).success;
    expect([isTaken({ permissionMode: "build" }), isTaken({ effort: "extra-high" })]).toEqual([true, true]);
    expect([isTaken({ permissionMode: "" }), isTaken({ permissionMode: 1 }), isTaken({ other: "a" })]).not.toContain(
      true,
    );
  });

  it("is taken from the settings only with a name and a command", () => {
    const isTaken = (agent: object) => schemas.updateSettings.safeParse([{ ownAgents: [agent] }]).success;
    expect(isTaken(mine)).toBe(true);
    expect(isTaken({ ...mine, inTerminal: "mine tui" })).toBe(true);
    expect(isTaken({ ...mine, name: " " })).toBe(false);
    expect(isTaken({ ...mine, command: "" })).toBe(false);
    expect(isTaken({ ...mine, id: "claude" })).toBe(false);
  });
});

it("keeps what belongs to an agent of another version, and opens its terminal as a shell", async () => {
  const stranger = "stranger" as ProviderId;
  expect(aboutAgent(stranger)).toMatchObject({ name: "stranger", modes: [] });
  expect(() => moduleOf(stranger)).toThrow("stranger");
  const folder = mkdtempSync(join(tmpdir(), "ade-agents-"));
  try {
    const store = new Store(folder, () => undefined);
    const tab: TerminalTab = {
      ...{ id: "t", projectId: "p", kind: "terminal", title: "t", shell: "powershell" },
      agent: { provider: stranger, sessionId: "s" },
    };
    store.state.projects.push({
      ...{ id: "p", name: "p", path: folder, env: "win", color: "#000000", provider: stranger },
      ...{ accounts: {}, commands: [], allowedSites: [] },
    });
    store.state.tabs.push(tab);
    store.state.accounts.push({ id: "a", provider: stranger, name: "Theirs", env: "win", dir: null });
    store.state.settings.agentsOff = [stranger];
    store.flush();
    const { state } = new Store(folder, () => undefined);
    expect(state.tabs).toMatchObject([{ agent: { provider: stranger } }]);
    expect(state.accounts).toMatchObject([{ provider: stranger, name: "Theirs" }]);
    // The other agents can be switched off and on beside it.
    const agentsOff = [...state.settings.agentsOff, FIRST_AGENT];
    expect(schemas.updateSettings.safeParse([{ agentsOff }]).success).toBe(true);
    const tell = vi.fn();
    expect(await firstCommand(store, tab, tell)).toBeUndefined();
    expect(tell).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("stranger"));
    tab.running = { provider: stranger, sessionId: "r", cwd: folder };
    expect(await firstCommand(store, tab, tell)).toBeUndefined();
    expect(tab.running).toBeDefined();
    // An agent the user has started in that shell is judged for itself.
    tell.mockClear();
    tab.running = { sessionId: "r", cwd: join(folder, "gone") };
    await firstCommand(store, tab, tell);
    expect(tell.mock.calls[0]).toEqual([expect.stringContaining("claude --resume r")]);
  } finally {
    rmSync(folder, { recursive: true });
  }
});
