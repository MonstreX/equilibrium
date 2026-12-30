import { expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "../../src/shared/defaults";
import type { Recent } from "../../src/shared/session-choice";
import type { Account, AppState, Project, ShellInfo } from "../../src/shared/types";

vi.stubGlobal("window", { ade: { invoke: vi.fn(), on: () => undefined } });
const { recentOf } = await import("../../src/renderer/recent");

const main: Account = { id: "main", provider: "claude", env: "win", name: "main", dir: null };
const shells: ShellInfo[] = [
  { id: "powershell", name: "PowerShell", env: "win" },
  { id: "cmd", name: "cmd", env: "win" },
];
const command = { id: "run", name: "Server", command: "npm run dev", shell: "cmd" };
const app = (more: Partial<AppState> = {}) =>
  ({
    ...{ accounts: [main], tabs: [], limits: {}, settings: { ...DEFAULT_SETTINGS } },
    ...more,
  }) as unknown as AppState;
const used = (recent: Recent[] | undefined, more: Partial<Project> = {}) =>
  ({ id: "p", env: "win", provider: "claude", accounts: {}, commands: [command], recent, ...more }) as Project;

const chat: Recent = { provider: "claude", accountId: "main", view: "chat" };
const terminal: Recent = { provider: "claude", accountId: "main", view: "terminal" };

it("shows the last three, the newest first", () => {
  const all: Recent[] = [{ shell: "cmd" }, chat, { commandId: "run" }, terminal];
  expect(recentOf(app(), used(all), shells)).toEqual([
    { kind: "shell", shell: shells[1] },
    { kind: "session", worker: { provider: "claude", account: main }, view: "chat" },
    { kind: "command", command },
  ]);
  expect(recentOf(app(), used(undefined), shells)).toEqual([]);
});

it("leaves out what is not there any more, and fills the place with older ones", () => {
  const all: Recent[] = [
    { provider: "claude", accountId: "gone", view: "chat" },
    { shell: "gone" },
    { commandId: "gone" },
    { provider: "own:gone", view: "chat" },
    chat,
  ];
  expect(recentOf(app(), used(all), shells)).toMatchObject([{ kind: "session", view: "chat" }]);
  const off = app({ settings: { ...DEFAULT_SETTINGS, agentsOff: ["claude"] } });
  expect(recentOf(off, used(all), shells)).toEqual([]);
});

it("does not offer a shell the project cannot use, nor its usual one", () => {
  const all: Recent[] = [{ shell: "cmd" }, { shell: "powershell" }];
  expect(recentOf(app(), used(all, { env: "wsl:x" }), shells)).toMatchObject([{ shell: { id: "powershell" } }]);
  expect(recentOf(app(), used(all), shells)).toMatchObject([{ shell: { id: "cmd" } }]);
});
