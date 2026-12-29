import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TabFolders } from "../../src/main/accounts/status";
import { statusTellers } from "../../src/main/agents";
import { parseStatus, statusSettings } from "../../src/main/agents/claude/status-line";
import { Store } from "../../src/main/store";
import type { TerminalTab } from "../../src/shared/types";

const status = (session_id: string, used_percentage: number | null, rate_limits?: object) =>
  JSON.stringify({ session_id, model: { id: "x" }, context_window: { used_percentage }, rate_limits });
const FIVE_HOURS = { five_hour: { used_percentage: 40, resets_at: 100 } };

describe("parseStatus", () => {
  it("reads what both shells of Windows save", () => {
    const text = status("s", 12.5, FIVE_HOURS);
    const expected = { sessionId: "s", context: 12.5, usage: { fiveHour: { usedPercent: 40, resetsAt: 100_000 } } };
    expect(parseStatus(Buffer.from(text))).toEqual(expected);
    expect(parseStatus(Buffer.from(`\ufeff${text}\r\n`, "utf16le"))).toEqual(expected);
  });

  it("does not mind missing numbers and half of a file", () => {
    expect(parseStatus(Buffer.from(status("s", null)))).toEqual({ sessionId: "s", context: undefined, usage: {} });
    expect(parseStatus(Buffer.from(status("s", 1).slice(0, 20)))).toBeNull();
    expect(parseStatus(Buffer.from('{"version":"2"}'))).toBeNull();
  });
});

describe("statusSettings", () => {
  const command = (settings: string | null) => JSON.parse(settings ?? "{}").statusLine?.command;

  it("saves the status with a command that Git Bash and PowerShell understand alike", () => {
    expect(command(statusSettings("win", "C:\\a b"))).toBe("findstr.exe '^' > 'C:/a b/status.json'");
    expect(statusSettings("win", "C:\\it's")).toBeNull();
  });

  it("makes the user's own status line a part of the settings in WSL", () => {
    const own = statusSettings("wsl:X", "", { command: "mine", padding: 2 });
    expect(JSON.parse(own ?? "").statusLine).toEqual({
      ...{ type: "command", padding: 2 },
      command: 'cat > "$ADE_RUN_DIR/status.json"\n{\nmine\n} < "$ADE_RUN_DIR/status.json"',
    });
  });
});

describe("TabFolders", () => {
  let root: string;
  let store: Store;
  let tab: TerminalTab;
  let folders: TabFolders;
  const accept = vi.fn();
  const running = vi.fn((): { accountId?: string } | undefined => ({ accountId: "a" }));
  const file = (name: string) => join(root, "run", "t", "win", name);

  beforeEach(() => {
    vi.clearAllMocks();
    root = realpathSync(mkdtempSync(join(tmpdir(), "ade-status-")));
    vi.stubEnv("USERPROFILE", root);
    store = new Store(join(root, "data"), () => undefined);
    store.state.accounts.push({ id: "a", provider: "claude", env: "win", name: "a", dir: join(root, "own") });
    store.state.projects.push({
      ...{ id: "p", name: "p", path: root, env: "win", color: "#000000", provider: "claude" },
      ...{ accounts: {}, commands: [], allowedSites: [] },
    });
    tab = { id: "t", projectId: "p", kind: "terminal", title: "t", shell: "cmd", accountId: "a" };
    store.state.tabs.push(tab);
    folders = new TabFolders(store, join(root, "run"), { accept }, running, statusTellers());
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    store.flush();
    rmSync(root, { recursive: true, force: true });
  });

  it("tells the shell the profile of the tab", async () => {
    await folders.prepare(tab);
    expect(readFileSync(file("claude"), "utf8")).toBe(join(root, "own"));
    expect(existsSync(file("status-settings.json"))).toBe(true);
    expect(readFileSync(file("status-line"), "utf8")).toBe("");
  });

  it("only renews the time of the files that stay the same, as a shell may read them just then", async () => {
    await folders.prepare(tab);
    const names = ["claude", "status-settings.json"];
    // Writing would fail.
    for (const name of names) chmodSync(file(name), 0o444);
    for (const name of names) utimesSync(file(name), 1, 1);
    await folders.prepare(tab);
    for (const name of names) expect(statSync(file(name)).mtimeMs).toBeGreaterThan(Date.now() - 60_000);
    for (const name of names) chmodSync(file(name), 0o644);
    store.state.accounts[0].dir = join(root, "moved");
    await folders.prepare(tab);
    expect(readFileSync(file("claude"), "utf8")).toBe(join(root, "moved"));
  });

  it("tells the profile also if the system does not answer, but no settings then", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const lost: TerminalTab = { ...tab, id: "w", shell: "wsl:ade-none" };
    await folders.prepare(lost);
    const folder = join(root, "run", "w", "ade-none");
    expect(readFileSync(join(folder, "claude"), "utf8")).toBe("");
    expect(existsSync(join(folder, "status-settings.json"))).toBe(false);
  }, 20_000);

  it("follows the context and the limits, and removes the folders of closed tabs", async () => {
    mkdirSync(join(root, "run", "closed", "win"), { recursive: true });
    await folders.prepare(tab);
    await folders.watch();
    expect(existsSync(join(root, "run", "closed"))).toBe(false);
    const tell = async (text: string, context: number | undefined) => {
      writeFileSync(file("status.json"), text);
      await vi.waitFor(() => expect(tab.context).toBe(context), 3000);
    };
    await tell(status("one", 10, FIVE_HOURS), 10);
    expect(accept.mock.calls).toEqual([
      [store.state.accounts[0], { fiveHour: { usedPercent: 40, resetsAt: 100_000 } }],
    ]);
    // The same limits once more are old ones by now.
    await tell(status("one", 11, FIVE_HOURS), 11);
    expect(accept).toHaveBeenCalledTimes(1);
    // A new conversation begins with nothing.
    await tell(status("two", null), undefined);

    running.mockReturnValueOnce(undefined);
    writeFileSync(file("status.json"), status("two", 50));
    await vi.waitFor(() => expect(running).toHaveBeenCalledTimes(4), 3000);
    expect(tab.context).toBeUndefined();

    // The agent goes on under the account it was started with, whatever the tab has now.
    store.state.accounts.push({ id: "b", provider: "claude", env: "win", name: "b", dir: join(root, "b") });
    tab.accountId = "b";
    await tell(status("two", 60, FIVE_HOURS), 60);
    expect(accept.mock.lastCall?.[0]).toBe(store.state.accounts[0]);
  });
});
