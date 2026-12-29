import { expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../../src/shared/defaults";
import { chatFontOf, resized, terminalFontOf, withoutZoom } from "../../src/shared/sections";

it("changes the size of one section and leaves the others", () => {
  const settings = { ...DEFAULT_SETTINGS, chatFontSize: 20 };
  expect(resized(settings, "chat", 1)).toEqual({ chatFontSize: 21 });
  expect(resized(settings, "chat", -1)).toEqual({ chatFontSize: 19 });
  expect(resized(settings, "chat", 0)).toEqual({ chatFontSize: DEFAULT_SETTINGS.chatFontSize });
  expect(resized(settings, "interface", 1)).toEqual({ uiFontSize: 14 });
  expect(resized(settings, "terminal", 1)).toEqual({ terminalFontSize: 14 });
  expect(resized(settings, "editor", 1)).toEqual({ monoFontSize: 14 });
});

it("stops at the smallest and at the largest size", () => {
  expect(resized({ ...DEFAULT_SETTINGS, chatFontSize: 100 }, "chat", 1)).toEqual({ chatFontSize: 100 });
  expect(resized({ ...DEFAULT_SETTINGS, chatFontSize: 6 }, "chat", -1)).toEqual({ chatFontSize: 6 });
});

it("takes the font of the interface or of the code where none is chosen", () => {
  const settings = { ...DEFAULT_SETTINGS, uiFont: "Arial", monoFont: "Consolas" };
  expect([chatFontOf(settings), terminalFontOf(settings)]).toEqual(["Arial", "Consolas"]);
  const chosen = { ...settings, chatFont: "Verdana", terminalFont: "Fira Code" };
  expect([chatFontOf(chosen), terminalFontOf(chosen)]).toEqual(["Verdana", "Fira Code"]);
});

it("makes nothing smaller than it was with a zoom for the whole window", () => {
  expect(withoutZoom({ zoom: 1.5, uiFontSize: 10, monoFontSize: 15 })).toEqual({
    ...{ uiFontSize: 15, chatFontSize: 23 },
    ...{ monoFontSize: 23, terminalFontSize: 23 },
  });
  expect(withoutZoom({ zoom: 3, uiFontSize: 32 })).toMatchObject({ uiFontSize: 96, chatFontSize: 96 });
  expect(withoutZoom({ uiFontSize: 16 })).toMatchObject({ uiFontSize: 16, chatFontSize: 16, terminalFontSize: 13 });
  // What has been chosen since then stays.
  const now = { uiFontSize: 13, chatFontSize: 18, monoFontSize: 14, terminalFontSize: 12 };
  expect(withoutZoom(now)).toEqual(now);
});
