import { expect, it, vi } from "vitest";

vi.stubGlobal("window", {
  ade: { host: "linux", invoke: async () => ({ ok: true }), on: () => undefined },
  matchMedia: () => ({ matches: true }),
});

const { PAGES, findSettings } = await import("../../src/renderer/settings/pages");
const { hintOf, nameOf } = await import("../../src/renderer/settings/words");

/** The window of the app on Linux. That of Windows is in the other tests. */

const ids = PAGES.flatMap(({ items }) => items.map(({ id }) => id));

it("has no settings on Linux that change nothing there", () => {
  expect(ids).toContain("taskbarFlash");
  expect(ids).not.toContain("hiddenDistros");
  expect(ids).not.toContain("taskbarBadge");
});

it("does not speak of Windows in the settings of Linux", () => {
  // Accounts and keys draw themselves.
  const words = ids.map((id) => `${nameOf(id)} ${hintOf(id)}`).join("\n");
  expect(words).not.toMatch(/Windows|WSL|PowerShell|Notepad/);
  expect(nameOf("notifyDone")).toBe("System notification when an agent has finished");
  expect(findSettings("powershell")).toEqual([]);
  expect(findSettings("windows")).toEqual([]);
});
