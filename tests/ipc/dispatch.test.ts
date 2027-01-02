import { describe, expect, it, vi } from "vitest";
import { host } from "../../src/main/env/host";
import { dispatch, type Handlers } from "../../src/main/ipc/dispatch";
import { createHandlers, type Parts } from "../../src/main/ipc/handlers";
import { webUrl } from "../../src/main/ipc/links";
import { pathsForTab } from "../../src/main/ipc/paths";
import { programOn } from "../../src/main/ipc/schemas";
import type { Store } from "../../src/main/store";

const handler = vi.fn();
const handlers = new Proxy({} as Handlers, { get: () => handler });

/** The modes of an agent that tells them only while it runs cannot be checked beforehand. */
const CHOSEN = { claude: { permissionMode: "plan", model: "opus" }, opencode: { permissionMode: "build" } };

describe("dispatch", () => {
  it("passes checked arguments and returns the value", async () => {
    handler.mockReturnValueOnce("done");
    expect(await dispatch(handlers, "termResize", ["tab", 80, 24])).toEqual({ ok: true, value: "done" });
    expect(handler).toHaveBeenLastCalledWith("tab", 80, 24);
  });

  it.each([
    ["an unknown method", "eval", ["1"]],
    ["a method of every object", "toString", []],
    ["a method without a check of its arguments", "stopAll", []],
    ["a wrong type", "termWrite", [1, "x"]],
    ["a missing argument", "termWrite", ["tab"]],
    ["an extra argument", "getState", ["x"]],
    ["arguments that are not a list", "getState", undefined],
    ["a size of zero", "termResize", ["tab", 0, 0]],
    ["an environment with a command in it", "listEnvDirs", ["wsl:x; rm", "/"]],
    ["the environment of another computer", "listEnvDirs", [host.env === "win" ? "linux" : "win", "/"]],
    ["a field the window may not change", "updateProject", ["p", { path: "C:\\" }]],
    ["an icon that is not a picture", "updateProject", ["p", { icon: "https://example.com/x.png" }]],
    ["a folder for a new account", "addAccount", [{ provider: "claude", env: "win", name: "x", dir: "C:\\" }]],
    ["a permission for no site", "updateProject", ["p", { allowedSites: [""] }]],
    ["an unknown action of the browser", "browserAction", ["t", "evaluate"]],
    ["an unknown answer about a site", "answerSite", ["r", "forever"]],
    ["an unknown setting", "updateSettings", [{ admin: true }]],
    ["an editor that is a script", "updateSettings", [{ editor: "C:\\x\\code.cmd" }]],
    ["an editor without its folder", "updateSettings", [{ editor: "notepad.exe" }]],
    ["an editor on another computer", "updateSettings", [{ editor: "\\\\server\\x\\notepad.exe" }]],
    ["permissions of the other agent", "updateSettings", [{ newChats: { codex: { permissionMode: "plan" } } }]],
    ["a choice for an unknown agent", "updateSettings", [{ newChats: { nobody: { model: "x" } } }]],
    ["an unknown choice for new chats", "updateSettings", [{ newChats: { claude: { folder: "C:\\" } } }]],
    ["three letters for a sign", "updateAccount", ["a", { letters: "ABC" }]],
    ["a word for a colour", "updateAccount", ["a", { color: "red" }]],
    ["a place for a file", "saveFile", ["t", "text", null, "C:\\x"]],
    ["a file without its version", "saveFile", ["t", "text", "latest"]],
  ])("refuses %s and runs nothing", async (_, method, args) => {
    handler.mockClear();
    expect((await dispatch(handlers, method, args)).ok).toBe(false);
    expect(handler).not.toHaveBeenCalled();
  });

  it.each([{ editor: "" }, { editor: "C:\\Program Files\\x\\Code.EXE" }, { newChats: CHOSEN }])(
    "takes the setting %j",
    async (settings) => {
      expect(await dispatch(handlers, "updateSettings", [settings])).toMatchObject({ ok: true });
      expect(handler).toHaveBeenLastCalledWith(settings);
    },
  );

  it("takes the path of an editor as the computer writes it", () => {
    const [windows, linux] = ["C:\\x\\Code.exe", "/usr/bin/code"];
    expect([windows, linux, "code", ""].map((path) => programOn("win").test(path))).toEqual([true, false, false, true]);
    expect([windows, linux, "code", ""].map((path) => programOn("linux").test(path))).toEqual([
      false,
      true,
      false,
      true,
    ]);
  });

  it("returns the text of an error", async () => {
    handler.mockRejectedValueOnce(new Error("Tab not found."));
    expect(await dispatch(handlers, "closeTab", ["x"])).toEqual({ ok: false, error: "Tab not found." });
  });
});

it.each([{ name: "Work" }, { letters: "\u{1f600}W", color: "#5b8def" }, { letters: "", color: "" }])(
  "takes the change of an account %j",
  async (patch) => {
    expect(await dispatch(handlers, "updateAccount", ["a", patch])).toMatchObject({ ok: true });
  },
);

describe("createHandlers", () => {
  it("refuses an account for a shell of another system", async () => {
    const parts = {
      store: { project: () => ({ id: "p", env: "win" }), state: {} },
      accounts: { handlers: () => ({}), ownAccount: () => undefined },
      pages: { handlers: () => ({}) },
      files: { handlers: () => ({}) },
      git: { handlers: () => ({}) },
      describing: { handlers: () => ({}) },
      edits: { handlers: () => ({}) },
      switches: { handlers: () => ({}) },
      browser: { handlers: () => ({}) },
    } as unknown as Parts;
    const { openTerminal } = createHandlers(parts);
    const open = async (shell: string) => openTerminal("p", { shell, accountId: "a" });
    await expect(open("wsl:Ubuntu")).rejects.toThrow("another environment");
    await expect(open("no-such-shell")).rejects.toThrow("Shell not found");
  });
});

describe("closing a tab or a pane", () => {
  it("does nothing if a click before has closed it", async () => {
    const parts = {
      store: { state: { tabs: [] } },
      accounts: { handlers: () => ({}) },
      pages: { handlers: () => ({}) },
      files: { handlers: () => ({}) },
      git: { handlers: () => ({}) },
      describing: { handlers: () => ({}) },
      edits: { handlers: () => ({}) },
      switches: { handlers: () => ({}) },
      browser: { handlers: () => ({}) },
    } as unknown as Parts;
    await expect(createHandlers(parts).closeTab("gone")).resolves.toBeUndefined();
    await expect(createHandlers(parts).closePane("gone")).resolves.toBeUndefined();
  });
});

describe("pathsForTab", () => {
  it("gives a chat only files its system can reach", () => {
    const project = { env: "wsl:Ubuntu" };
    const store = { tab: () => ({ kind: "chat", projectId: "p" }), project: () => project } as unknown as Store;
    const from = (distro: string) => pathsForTab(store, "t", [`\\\\wsl.localhost\\${distro}\\home\\me\\f.txt`]);
    expect(from("Ubuntu")).toEqual(["/home/me/f.txt"]);
    expect(() => from("Other")).toThrow("cannot be reached");
    project.env = "win";
    expect(pathsForTab(store, "t", ["E:\\a b.txt"])).toEqual(["E:\\a b.txt"]);
  });
});

describe("webUrl", () => {
  it("lets only web pages through", () => {
    expect(webUrl("https://example.com/a?b=1")).toBe("https://example.com/a?b=1");
    expect(webUrl("http://localhost:5173")).toBe("http://localhost:5173/");
    for (const link of ["file:///C:/x.exe", "javascript:alert(1)", "ms-settings:", "C:\\x.exe", "nonsense"]) {
      expect(() => webUrl(link), link).toThrow("Link not opened");
    }
  });
});
