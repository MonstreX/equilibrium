import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BrowserWindow } from "electron";
import { expect, it, vi } from "vitest";

const { setAppUserModelId, createFromDataURL, getPath, shell } = vi.hoisted(() => ({
  setAppUserModelId: vi.fn(),
  createFromDataURL: vi.fn((url: string) => ({ url })),
  getPath: vi.fn(),
  shell: { readShortcutLink: vi.fn(), writeShortcutLink: vi.fn(() => true) },
}));
vi.mock("electron", () => ({ app: { setAppUserModelId, getPath }, nativeImage: { createFromDataURL }, shell }));

import { windows } from "../src/main/desktop/windows";

const setOverlayIcon = vi.fn();
const window = Object.assign(new EventEmitter(), { setOverlayIcon });
const asWindow = window as unknown as BrowserWindow;

it("tells the question of Windows about its end from the end itself", () => {
  const events = { mayEnd: vi.fn(), ending: vi.fn() };
  windows.followEnd(asWindow, events);
  window.emit("query-session-end");
  expect([events.mayEnd.mock.calls.length, events.ending.mock.calls.length]).toEqual([1, 0]);
  window.emit("session-end");
  expect([events.mayEnd.mock.calls.length, events.ending.mock.calls.length]).toEqual([1, 1]);
});

it("sets the sign with its words, and takes it away", () => {
  windows.showBadge(asWindow, { picture: "data:image/png;base64,AA", words: "one" });
  expect(setOverlayIcon).toHaveBeenLastCalledWith({ url: "data:image/png;base64,AA" }, "one");
  windows.showBadge(asWindow, null);
  expect(setOverlayIcon).toHaveBeenLastCalledWith(null, "");
});

it("has the name of the shortcut only when it is installed", () => {
  windows.introduce("Name", true);
  expect(setAppUserModelId).toHaveBeenLastCalledWith("Name");
  windows.introduce("Name", false);
  expect(setAppUserModelId).toHaveBeenLastCalledWith(process.execPath);
});

it("leads the shortcuts of the Start menu, the desktop and the taskbar to the small program of the package", () => {
  const root = mkdtempSync(join(tmpdir(), "ade-places-"));
  const own = process.execPath;
  const program = join(root, "Some.exe");
  const files = [
    join(root, "desktop", "Some.lnk"),
    join(root, "appData", "Microsoft", "Windows", "Start Menu", "Programs", "Some.lnk"),
    join(root, "appData", "Microsoft", "Internet Explorer", "Quick Launch", "User Pinned", "TaskBar", "Some.lnk"),
  ];
  for (const file of files) {
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, "");
  }
  getPath.mockImplementation((name: string) => join(root, name));
  shell.readShortcutLink.mockReturnValue({ target: program });
  try {
    process.execPath = program;
    windows.leadShortcuts();
    expect(shell.writeShortcutLink).not.toHaveBeenCalled();
    writeFileSync(join(root, "SomeStart.exe"), "");
    windows.leadShortcuts();
    const target = expect.objectContaining({ target: join(root, "SomeStart.exe") });
    expect(shell.writeShortcutLink.mock.calls).toEqual(files.map((file) => [file, "update", target]));
  } finally {
    process.execPath = own;
    rmSync(root, { recursive: true, force: true });
  }
});
