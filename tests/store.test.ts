import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Store } from "../src/main/store";
import { DEFAULT_SETTINGS } from "../src/shared/defaults";

let dir: string;
const open = () => new Store(dir, () => undefined);
const resize = (store: Store, value: number) => {
  store.state.settings.uiFontSize = value;
  store.flush();
};
const file = () => join(dir, "state.json");

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ade-store-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("the state after a restart", () => {
  it("has nothing to say at the first start and after an ordinary end", () => {
    const store = open();
    expect(store.notice).toBeNull();
    resize(store, 15);
    store.flushAtQuit();
    const next = open();
    expect(next.notice).toBeNull();
    expect(next.state.settings.uiFontSize).toBe(15);
  });

  it("is saved at the beginning of the end, so a failure on the way loses nothing", () => {
    const store = open();
    resize(store, 15);
    store.saveBeforeQuit();
    const next = open();
    expect(next.notice).toBeNull();
    expect(next.state.settings.uiFontSize).toBe(15);
  });

  it("gets the defaults for settings that an earlier version did not know", () => {
    // There was one zoom for the whole window.
    writeFileSync(file(), JSON.stringify({ projects: [], tabs: [], settings: { zoom: 2, commandField: false } }));
    const sizes = { uiFontSize: 26, chatFontSize: 26, monoFontSize: 26, terminalFontSize: 26 };
    expect(open().state.settings).toEqual({ ...DEFAULT_SETTINGS, ...sizes, commandField: false });
  });

  it("lets messages go into the answer after an earlier version, and then keeps the choice of the user", () => {
    const save = (settings: object) => writeFileSync(file(), JSON.stringify({ projects: [], tabs: [], settings }));
    save({ duringWork: "queue" });
    expect(open().state.settings.duringWork).toBe("answer");
    save({ duringWork: "queue", usageOnIcons: true });
    expect(open().state.settings.duringWork).toBe("queue");
  });

  it.each([
    ["narrow", 0],
    ["medium", 20],
    ["full", 100],
    [-15, -15],
    [undefined, 0],
  ])("takes over the width of the chat: %s", (chatWidth, now) => {
    const settings = { chatWidth };
    writeFileSync(file(), JSON.stringify({ projects: [], tabs: [], settings }));
    expect(open().state.settings.chatWidth).toBe(now);
  });

  it("puts the bars of an earlier version away once, and then keeps the choice of the user", () => {
    const places = { usageInProjects: true, usageInTabs: true };
    const save = (settings: object) => writeFileSync(file(), JSON.stringify({ projects: [], tabs: [], settings }));
    save(places);
    expect(open().state.settings).toMatchObject({ usageOnIcons: true, usageInProjects: false, usageInTabs: false });
    save({ ...places, usageOnIcons: false });
    expect(open().state.settings).toMatchObject({ usageOnIcons: false, ...places });
  });

  it("takes over the sides of the panels from an earlier version", () => {
    writeFileSync(file(), JSON.stringify({ projects: [], tabs: [], settings: { sidebarsSwapped: true } }));
    expect(open().state.settings).toEqual({ ...DEFAULT_SETTINGS, arrangement: "files-main-projects" });
  });

  it("takes over the permissions of new chats from an earlier version", () => {
    const settings = { claudeMode: "plan", codexMode: "" };
    writeFileSync(file(), JSON.stringify({ projects: [], tabs: [], settings }));
    expect(open().state.settings).toEqual({ ...DEFAULT_SETTINGS, newChats: { claude: { permissionMode: "plan" } } });
  });

  it("does not come back with a login that belongs to no project", () => {
    const tab = { id: "t", kind: "terminal", title: "Login", shell: "powershell" };
    const tabs = [
      { ...tab, projectId: "" },
      { ...tab, id: "u", projectId: "p" },
    ];
    writeFileSync(file(), JSON.stringify({ projects: [], tabs }));
    expect(open().state.tabs.map(({ id }) => id)).toEqual(["u"]);
  });

  it.each([
    [true, "always"],
    [false, "never"],
    ["busy", "busy"],
  ])("takes over from an earlier version whether it asks before closing: %s", (confirmClose, now) => {
    writeFileSync(file(), JSON.stringify({ projects: [], tabs: [], settings: { confirmClose } }));
    expect(open().state.settings.confirmClose).toBe(now);
  });

  it("has no groups if an earlier version has saved it", () => {
    writeFileSync(file(), JSON.stringify({ projects: [], tabs: [] }));
    expect(open().state.groups).toEqual([]);
  });

  it("knows that the last run has failed", () => {
    resize(open(), 15);
    const next = open();
    expect(next.notice).toContain("ended with a crash");
    expect(next.state.settings.uiFontSize).toBe(15);
  });

  it.each([
    ["is empty", ""],
    ["has only zeros", "\0".repeat(100)],
    ["is something else", "[]"],
  ])("comes from the copy if the file %s", (_name, content) => {
    const store = open();
    resize(store, 15);
    resize(store, 16);
    writeFileSync(file(), content);
    const next = open();
    expect(next.state.settings.uiFontSize).toBe(15);
    expect(next.notice).toContain("previous copy");
    // The next save must not put the damaged file in place of the good copy.
    resize(next, 17);
    writeFileSync(file(), content);
    expect(open().state.settings.uiFontSize).toBe(15);
    expect(readdirSync(dir).filter((name) => name.includes("state.json.broken-")).length).toBeGreaterThan(0);
  });

  it("is saved also if the copy cannot be written, and the user is told once", () => {
    const problem = vi.fn();
    const store = new Store(dir, () => undefined, problem);
    // A folder in place of the copy makes the writing fail.
    mkdirSync(join(dir, "state.previous.json"));
    for (const value of [11, 12, 13]) resize(store, value);
    expect(problem.mock.calls).toEqual([[expect.stringContaining("backup copy")]]);
    store.flushAtQuit();
    const next = open();
    expect(next.state.settings.uiFontSize).toBe(13);
    expect(next.notice).toBeNull();
  });

  it("comes from the copy if the file cannot be read, and the file is kept", () => {
    const store = open();
    resize(store, 15);
    resize(store, 16);
    rmSync(file());
    mkdirSync(file());
    const next = open();
    expect(next.state.settings.uiFontSize).toBe(15);
    expect(next.notice).toContain("previous copy");
    expect(readdirSync(dir).some((name) => name.startsWith("state.json.broken-"))).toBe(true);
  });

  it("does not write over a file that is held by another program", async () => {
    const store = open();
    resize(store, 15);
    resize(store, 16);
    const script = `$f = [IO.File]::Open('${file()}', 'Open', 'Read', 'None'); 'held'; [Console]::In.ReadLine() | Out-Null`;
    const holder = spawn("powershell.exe", ["-NoProfile", "-Command", script]);
    await new Promise((held) => holder.stdout.once("data", held));
    const next = open();
    expect(next.state.settings.uiFontSize).toBe(15);
    expect(next.notice).toContain("Another program is using");
    expect(() => resize(next, 17)).toThrow();
    const end = new Promise((done) => holder.once("exit", done));
    holder.stdin.end("\n");
    await end;
    resize(next, 17);
    expect(open().state.settings.uiFontSize).toBe(17);
    const [kept] = readdirSync(dir).filter((name) => name.startsWith("state.json.broken-"));
    expect(JSON.parse(readFileSync(join(dir, kept), "utf8")).settings.uiFontSize).toBe(16);
  }, 20_000);

  it("comes from the copy if the file is gone", () => {
    const store = open();
    resize(store, 15);
    resize(store, 16);
    rmSync(file());
    expect(open().state.settings.uiFontSize).toBe(15);
  });

  it("starts empty and says so if both files are damaged", () => {
    writeFileSync(file(), "{");
    writeFileSync(join(dir, "state.previous.json"), "{");
    const store = open();
    expect(store.state.projects).toEqual([]);
    expect(store.notice).toContain("cannot be read");
    expect(existsSync(file())).toBe(false);
    expect(readdirSync(dir)).toHaveLength(2);
  });
});
