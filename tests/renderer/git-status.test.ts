import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { statusClass, statusOf, statusText, withStatus } from "../../src/renderer/files/status";
import { THEMES } from "../../src/shared/defaults";
import type { GitStatus } from "../../src/shared/types";
import { contrast, mix, over, readColor } from "./contrast";

it("gives every letter of git its colour and its words", () => {
  const letters = { M: "modified", R: "modified", T: "modified", A: "added", C: "added", D: "deleted", U: "conflict" };
  const others = { "?": "new", "!": "ignored", "•": "modified", X: "modified" };
  for (const [letter, color] of Object.entries({ ...letters, ...others })) {
    expect(statusClass(letter), letter).toBe(` git-status--${color}`);
  }
  expect(statusClass(undefined)).toBe("");
  expect(["U", "R", "C", "T", "!", "•", "X"].map(statusText)).toEqual([
    ...["conflict", "renamed", "copied", "type changed", "ignored", "has changes", "X"],
  ]);
  expect([withStatus("a.ts", "U"), withStatus("a.ts", undefined)]).toEqual(["a.ts (conflict)", "a.ts"]);
});

it("finds the status of files and folders", () => {
  const status: GitStatus = {
    ...{ isRepo: true, branch: "main", ignored: ["Debug.log"] },
    changes: [
      { path: "src/Main.ts", status: "U" },
      { path: "module", status: "M", dir: true },
      { path: "nested/", status: "?", dir: true },
      // A folder has taken the place of a file.
      { path: "config", status: "D" },
      { path: "config/a.ini", status: "?" },
      // The same with repositories that are no submodules any more.
      { path: "freed", status: "D", dir: true },
      { path: "freed/", status: "?", dir: true },
      { path: "taken", status: "D", dir: true },
      { path: "taken/a.ts", status: "A" },
      // Only the case of the name has been changed.
      { path: "Button.tsx", status: "D" },
      { path: "button.tsx", status: "A" },
      { path: "Gone.ts", status: "D" },
    ],
  };
  const file = (path: string, anyCase = false) => statusOf(status, path, { anyCase });
  const folder = (path: string, anyCase = false) => statusOf(status, path, { dir: true, anyCase });
  expect([file("src/Main.ts"), file("src"), file("other.ts"), file("Debug.log")]).toEqual([
    ...["U", undefined, undefined, "!"],
  ]);
  // Windows opens a file under any spelling of its name.
  expect([file("SRC/main.ts"), file("SRC/main.ts", true), file("debug.LOG", true)]).toEqual([undefined, "U", "!"]);
  expect([folder("src"), folder("sr"), folder("module"), folder("nested")]).toEqual(["•", undefined, "M", "?"]);
  expect([folder("config"), folder("SRC"), folder("SRC", true), folder("Module", true)]).toEqual([
    ...["•", undefined, "•", "M"],
  ]);
  expect([folder("freed"), folder("taken")]).toEqual(["?", "•"]);
  const names = ["button.tsx", "Button.tsx", "BUTTON.tsx", "gone.ts"];
  expect(names.map((name) => file(name, true))).toEqual(["A", "D", "A", "D"]);
  expect(statusOf(undefined, "a.ts")).toBeUndefined();
});

it("tells files that are gone from those that git only does not track any more", () => {
  const status: GitStatus = {
    ...{ isRepo: true, branch: "main", ignored: [".env"] },
    changes: [
      { path: ".env", status: "D" },
      { path: "lib/a.ts", status: "R", oldPath: "src/a.ts" },
      { path: "lib/b.ts", status: "C", oldPath: "copied/b.ts" },
      { path: "lib/c.ts", status: "D", oldPath: "far/c.ts" },
    ],
  };
  const files = [".env", ".ENV", "lib/a.ts", "src/a.ts", "SRC/a.ts", "copied/b.ts", "far/c.ts"];
  expect(files.map((path) => statusOf(status, path, { anyCase: true }))).toEqual([
    ...["!", "!", "R", "D", "D", undefined, "D"],
  ]);
  expect(["src", "lib", "copied"].map((path) => statusOf(status, path, { dir: true }))).toEqual(["•", "•", undefined]);
});

it("has colours that can be read on every theme, also under the mouse and in the active tab", () => {
  const css = readFileSync(resolve(import.meta.dirname, "../../src/renderer/styles/tokens.css"), "utf8");
  // The places are calculated here as the style sheet does it.
  expect(css).toContain("--color-hover: color-mix(in oklab, var(--color-text) 9%, transparent)");
  expect(css).toMatch(
    /--color-tab-active: light-dark\(\s*var\(--color-background\),\s*color-mix\(in oklab, var\(--color-text\) 14%, var\(--color-surface\)\)/,
  );
  const colors = [...css.matchAll(/--color-git-(\w+): light-dark\((#\w{6}), (#\w{6})\)/g)];
  expect(colors).toHaveLength(6);
  const weak = THEMES.flatMap(({ id, dark, colors: { text: ink, surface: bar, background } }) => {
    const [text, surface] = [ink, bar].map(readColor);
    const tab = dark ? mix(text, surface, 0.14) : readColor(background);
    return Object.entries({ list: surface, hover: over(text, surface, 0.09), tab }).flatMap(([place, behind]) =>
      colors
        .map(([, status, ...pair]) => ({ status, value: contrast(readColor(pair[dark ? 1 : 0]), behind) }))
        .filter(({ value }) => value < 4.5)
        .map(({ status, value }) => `${id} ${place} ${status} ${value.toFixed(2)}`),
    );
  });
  expect(weak).toEqual([]);
});
