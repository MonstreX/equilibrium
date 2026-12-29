import { EventEmitter } from "node:events";
import type { BrowserWindow } from "electron";
import { expect, it, vi } from "vitest";

const { setAppUserModelId, createFromDataURL } = vi.hoisted(() => ({
  setAppUserModelId: vi.fn(),
  createFromDataURL: vi.fn((url: string) => ({ url })),
}));
vi.mock("electron", () => ({ app: { setAppUserModelId }, nativeImage: { createFromDataURL } }));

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
