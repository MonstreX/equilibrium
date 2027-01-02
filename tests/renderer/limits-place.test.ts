import { expect, it, vi } from "vitest";

vi.hoisted(() => {
  vi.stubGlobal("window", {
    ade: { invoke: async () => ({ ok: true }), on: () => undefined },
    matchMedia: () => ({ matches: true }),
  });
});

import { isWanted } from "../../src/renderer/components/UsageView";
import { DEFAULT_SETTINGS } from "../../src/shared/defaults";
import type { Settings } from "../../src/shared/types";

/** Whether they stand in the status bar and in the chat. */
const places = (change: Partial<Settings>) =>
  (["status", "line"] as const).map((look) => isWanted(look, { ...DEFAULT_SETTINGS, ...change }));

it("shows the limits of the open tab in one place, and never nowhere unless the user wants that", () => {
  expect(places({})).toEqual([true, false]);
  expect(places({ chatLimits: "words" })).toEqual([true, false]);
  expect(places({ chatLimits: "chat" })).toEqual([false, true]);
  expect(places({ statusBar: false })).toEqual([false, true]);
  expect(places({ usageInChat: false })).toEqual([false, false]);
  expect(places({ usageInChat: false, chatLimits: "chat" })).toEqual([false, false]);
});
