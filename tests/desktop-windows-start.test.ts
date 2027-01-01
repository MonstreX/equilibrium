import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { leadShortcuts, leaveColors, starterOf } from "../src/main/desktop/windows-start";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "ade-start-"));
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

it("knows the small program only where the package has put it", () => {
  const program = join(root, "Some.exe");
  expect(starterOf(program)).toBeUndefined();
  writeFileSync(join(root, "SomeStart.exe"), "");
  expect(starterOf(program)).toBe(join(root, "SomeStart.exe"));
  writeFileSync(join(root, "some"), "");
  expect(starterOf(join(root, "some"))).toBeUndefined();
});

it("leaves the colours of the theme once, and anew when they change", () => {
  const file = join(root, "splash.txt");
  leaveColors(root, { background: "#16181d", text: "#d7dae0" });
  expect(readFileSync(file, "utf8")).toBe("#16181d #d7dae0");
  utimesSync(file, 1, 1);
  leaveColors(root, { background: "#16181d", text: "#d7dae0" });
  expect(statSync(file).mtimeMs).toBe(1000);
  leaveColors(root, { background: "#ffffff", text: "#1f2430" });
  expect(readFileSync(file, "utf8")).toBe("#ffffff #1f2430");
  const said = vi.spyOn(console, "error").mockReturnValue();
  leaveColors(join(root, "gone"), { background: "#000000", text: "#ffffff" });
  expect(said).toHaveBeenCalledOnce();
});

it("leads only the shortcuts of this app to the small program", () => {
  const [program, starter] = ["D:\\Apps\\Some.exe", "D:\\Apps\\SomeStart.exe"];
  const links: Record<string, { target: string; icon?: string }> = {
    "Some.lnk": { target: program, icon: program },
    "Mine.LNK": { target: "d:\\apps\\some.exe", icon: "D:\\my.ico" },
    "Plain.lnk": { target: program, icon: "" },
    "Copy.lnk": { target: "E:\\Apps\\Some.exe", icon: program },
    "Done.lnk": { target: starter },
    "Broken.lnk": { target: "" },
  };
  const folder = join(root, "menu");
  mkdirSync(folder);
  for (const name of [...Object.keys(links), "Some.exe", "notes.txt"]) writeFileSync(join(folder, name), "");
  const readShortcutLink = vi.fn((file: string) => {
    const link = links[file.slice(folder.length + 1)];
    if (!link?.target) throw new Error("Failed to read shortcut link");
    return link;
  });
  const writeShortcutLink = vi.fn().mockReturnValue(true);
  const unknown = () => {
    throw new Error("Failed to get 'desktop' path");
  };
  const places = [unknown, () => join(root, "no such folder"), () => folder];
  leadShortcuts(places, program, starter, { readShortcutLink, writeShortcutLink });
  expect(readShortcutLink).toHaveBeenCalledTimes(6);
  const own = { target: starter, icon: starter, iconIndex: 0 };
  expect(writeShortcutLink.mock.calls.sort(([one], [two]) => one.localeCompare(two))).toEqual([
    [join(folder, "Mine.LNK"), "update", { target: starter }],
    [join(folder, "Plain.lnk"), "update", own],
    [join(folder, "Some.lnk"), "update", own],
  ]);
});
