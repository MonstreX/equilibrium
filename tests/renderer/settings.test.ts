import { beforeEach, expect, it, vi } from "vitest";

vi.hoisted(() => {
  vi.stubGlobal("window", {
    ade: { invoke: async () => ({ ok: true }), on: () => undefined },
    matchMedia: () => ({ matches: true }),
    ...{ setTimeout: () => 1, clearTimeout: () => undefined },
  });
});

import { findSettings, PAGES } from "../../src/renderer/settings/pages";
import { DEFAULT_SETTINGS } from "../../src/shared/defaults";
import { setLanguage } from "../../src/shared/texts";

beforeEach(() => setLanguage("en"));

const found = (query: string) => findSettings(query).map(({ id, items }) => [id, ...items.map((item) => item.id)]);

it("has a place for every setting", () => {
  const shown = PAGES.flatMap(({ items }) => items.flatMap(({ names }) => names));
  expect(new Set(shown).size).toBe(shown.length);
  // The widths are changed with the mouse; own themes are made on the page with the colours.
  const others = ["leftWidth", "rightWidth", "customThemes"];
  expect([...shown, ...others].sort()).toEqual(Object.keys(DEFAULT_SETTINGS).sort());
});

it("finds a setting by any word it shows, in any order", () => {
  expect(found("thinking")).toEqual([["chat", "showThoughts"]]);
  expect(found("  PASTING several ")).toEqual([["terminal", "pasteWarning"]]);
  // A word of the explanation.
  expect(found("visual studio")).toEqual([["files", "editor"]]);
  expect(found("no such thing")).toEqual([]);
});

it("finds colours, keys and whole pages", () => {
  expect(found("cursor")).toEqual([["appearance", "colors"]]);
  expect(found("split down")).toEqual([["keys", "keys"]]);
  for (const key of ["Ctrl+Shift+F", "ctrl+s", "F2"]) expect(found(key)).toEqual([["keys", "keys"]]);
  const notifications = PAGES.find(({ id }) => id === "notifications")?.items.map(({ id }) => id) ?? [];
  expect(notifications).toContain("notifyDone");
  expect(found("notifications")).toEqual([["notifications", ...notifications]]);
});

it("finds a setting by the values it may have", () => {
  expect(found("paper")).toEqual([["appearance", "theme"]]);
  // The list of keys has it too: there it opens a new line in the editor.
  expect(found("ctrl+enter")).toEqual([
    ["chat", "sendWith"],
    ["keys", "keys"],
  ]);
  expect(found("two columns")).toEqual([["files", "diffColumns"]]);
  expect(found("marimba")).toEqual([["notifications", "soundAsk", "soundDone"]]);
});

it("searches in the language of the window", () => {
  setLanguage("ru");
  expect(found("размышления")).toEqual([["chat", "showThoughts"]]);
  expect(found("thinking")).toEqual([]);
});
