import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import type { BrowserWindow } from "electron";
import { expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: { setAppUserModelId: vi.fn(), setDesktopName: vi.fn() },
  nativeImage: { createFromDataURL: vi.fn(() => ({})) },
  powerMonitor: { on: vi.fn(), off: vi.fn() },
}));

import { linux } from "../src/main/desktop/linux";
import { windows } from "../src/main/desktop/windows";

/**
 * What every desktop keeps to (ADR-0010), as far as it can be seen without a window. The sign on the icon and the end of
 * the system are checked with a real one in `app/alerts.e2e.ts` and `app/restore.e2e.ts`.
 */
const DESKTOPS = [
  { name: "Windows", desktop: windows },
  { name: "Linux", desktop: linux },
];

it.each(DESKTOPS)("$name has an icon among the files of the app", ({ desktop }) => {
  expect(existsSync(join(resolve(import.meta.dirname, "../resources/logo"), desktop.icon))).toBe(true);
});

it.each(DESKTOPS)("$name takes a sign, none, and the name of the program without a failure", ({ desktop }) => {
  const window = Object.assign(new EventEmitter(), { setOverlayIcon: vi.fn() }) as unknown as BrowserWindow;
  desktop.introduce("Name", true);
  desktop.showBadge(window, { picture: "data:image/png;base64,", words: "one" });
  desktop.showBadge(window, null);
  const events = { mayEnd: vi.fn(), ending: vi.fn() };
  desktop.followEnd(window, events);
  expect(events.mayEnd).not.toHaveBeenCalled();
  expect(events.ending).not.toHaveBeenCalled();
});
