import { EventEmitter } from "node:events";
import type { BrowserWindow } from "electron";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { showWhenReady, wasShown } from "../src/main/first-show";

const show = vi.fn();
let isDestroyed: boolean;
let window: EventEmitter;
let page: EventEmitter;

beforeEach(() => {
  vi.useFakeTimers();
  show.mockClear();
  isDestroyed = false;
  page = new EventEmitter();
  window = Object.assign(new EventEmitter(), { webContents: page, isDestroyed: () => isDestroyed });
  showWhenReady(window as BrowserWindow, show, false);
});
afterEach(() => {
  vi.useRealTimers();
});

it("shows the window with its first picture, and only once", () => {
  page.emit("did-finish-load");
  expect(show).not.toHaveBeenCalled();
  // A second start of the app leaves it alone until then.
  expect(wasShown(window as BrowserWindow)).toBe(false);
  window.emit("ready-to-show");
  expect(show).toHaveBeenCalledTimes(1);
  expect(wasShown(window as BrowserWindow)).toBe(true);
  vi.advanceTimersByTime(5000);
  expect(show).toHaveBeenCalledTimes(1);
});

it("shows it soon after the page is there if nobody tells of the picture", () => {
  vi.advanceTimersByTime(5000);
  expect(show).not.toHaveBeenCalled();
  page.emit("did-finish-load");
  vi.advanceTimersByTime(500);
  expect(show).toHaveBeenCalledTimes(1);
  window.emit("ready-to-show");
  expect(show).toHaveBeenCalledTimes(1);
});

it("waits for the picture where it is always told", () => {
  page.removeAllListeners();
  window.removeAllListeners();
  showWhenReady(window as BrowserWindow, show, true);
  page.emit("did-finish-load");
  vi.advanceTimersByTime(5000);
  expect(show).not.toHaveBeenCalled();
  window.emit("ready-to-show");
  expect(show).toHaveBeenCalledTimes(1);
});

it("leaves a window alone that has been closed meanwhile", () => {
  page.emit("did-finish-load");
  isDestroyed = true;
  vi.advanceTimersByTime(5000);
  expect(show).not.toHaveBeenCalled();
});
