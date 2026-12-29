import { beforeEach, expect, it, vi } from "vitest";
import type { SavedSession } from "../../src/shared/api";
import { setLanguage } from "../../src/shared/texts";
import type { Account, AppState, Project } from "../../src/shared/types";

const invoke = vi.fn();
vi.stubGlobal("window", { ade: { invoke } });
const { useView } = await import("../../src/renderer/state");
const { foldersOf, matches, openSession } = await import("../../src/renderer/sessions");
const { accountsText } = await import("../../src/renderer/components/ConversationFacts");

beforeEach(() => setLanguage("en"));

const session: SavedSession = {
  ...{ env: "win", provider: "claude", sessionId: "1a2b", title: "Fix the cart", folder: "C:\\work\\shop" },
  ...{ branch: "feature/pay", isArchived: false, updatedAt: 0 },
};

it("finds a conversation by any words that are known of it", () => {
  for (const query of ["", "cart", "CART shop", "pay fix", "1a2b", "my site"])
    expect(matches(session, query, "My Site"), query).toBe(true);
  expect(matches(session, "cart basket", "My Site")).toBe(false);
  expect(matches({ ...session, title: "" }, "untitled")).toBe(true);
});

it("asks for each folder once", () => {
  const others = [
    session,
    { ...session, folder: "C:\\a" },
    { ...session, folder: "" },
    { ...session, env: "wsl:U" as const },
  ];
  expect(foldersOf([session, ...others])).toEqual({ win: ["C:\\a", "C:\\work\\shop"], "wsl:U": ["C:\\work\\shop"] });
});

it("names only the accounts that have the conversation", () => {
  const account = { env: "win", provider: "claude" };
  const accounts = [
    { ...account, id: "m", name: "Main", dir: null },
    { ...account, id: "w", name: "Work", dir: "C:\\w" },
    { ...account, id: "c", name: "Main", dir: null, provider: "codex" },
    { ...account, id: "d", name: "Other", dir: "C:\\d", provider: "codex" },
  ] as Account[];
  const app = { accounts, projects: [], tabs: [] } as unknown as AppState;
  const project = { id: "p", env: "win" } as Project;
  expect(accountsText({ app, project, one: session })).toBe("Main, Work");
  // Claude Code shares conversations by projects, Codex all of them.
  expect(accountsText({ app, project: undefined, one: session })).toBe("Main");
  expect(accountsText({ app, project: undefined, one: { ...session, provider: "codex" } })).toBe("Main, Other");
});

it("takes a conversation out of the archive only for an agent that has one", async () => {
  const project = { id: "p", env: "win", path: session.folder, accounts: {} } as Project;
  const app = { accounts: [], projects: [project], tabs: [], activeTabs: {}, activeProjectId: "p" };
  useView.setState({ app: app as unknown as AppState });
  const callsFor = async (one: SavedSession) => {
    invoke.mockReset().mockResolvedValue({ id: "t" });
    await openSession(one, {});
    return invoke.mock.calls.map(([name]) => name);
  };
  const old = { ...session, projectId: "p", isOld: true };
  expect(await callsFor(old)).toContain("archiveSession");
  const other = await callsFor({ ...old, provider: "opencode" });
  expect(other).not.toContain("archiveSession");
  expect(other).toContain("openChat");
});
