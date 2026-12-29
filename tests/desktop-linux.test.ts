import { EventEmitter } from "node:events";
import type { BrowserWindow } from "electron";
import { expect, it, vi } from "vitest";

const { setDesktopName, listeners } = vi.hoisted(() => ({
  setDesktopName: vi.fn(),
  listeners: new Set<() => void>(),
}));
vi.mock("electron", () => ({
  app: { setDesktopName },
  powerMonitor: {
    on: (_name: "shutdown", listener: () => void) => listeners.add(listener),
    off: (_name: "shutdown", listener: () => void) => listeners.delete(listener),
  },
}));

import { linux } from "../src/main/desktop/linux";

it("has the name of its file in the menu only when it is installed", () => {
  linux.introduce("Name", false);
  expect(setDesktopName).not.toHaveBeenCalled();
  linux.introduce("Name", true);
  expect(setDesktopName).toHaveBeenCalledExactlyOnceWith("name.desktop");
});

it("tells of the end of the system as long as the window is there", () => {
  const window = new EventEmitter();
  const events = { mayEnd: vi.fn(), ending: vi.fn() };
  linux.followEnd(window as BrowserWindow, events);
  for (const listener of listeners) listener();
  expect([events.mayEnd.mock.calls.length, events.ending.mock.calls.length]).toEqual([0, 1]);
  window.emit("closed");
  expect(listeners.size).toBe(0);
});
