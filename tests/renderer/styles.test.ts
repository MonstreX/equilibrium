import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";
import { THEMES } from "../../src/shared/defaults";
import { contrast, readColor } from "./contrast";

const RENDERER = resolve(import.meta.dirname, "../../src/renderer");
const read = (extension: RegExp) =>
  readdirSync(RENDERER, { recursive: true, encoding: "utf8" })
    .filter((name) => extension.test(name))
    .map((name) => readFileSync(join(RENDERER, name), "utf8"))
    .join("\n");

it("uses only variables that somebody sets", () => {
  // Without a value the browser drops the whole line and says nothing.
  const [css, code] = [read(/\.css$/), read(/\.tsx?$/)];
  const used = new Set([...css.matchAll(/var\((--[\w-]+)/g)].map(([, name]) => name));
  const own = [...css.matchAll(/^\s*(--[\w-]+):/gm), ...code.matchAll(/["'`](--[\w-]+)["'`]/g)].map(([, name]) => name);
  const known = new Set([...own, ...Object.keys(THEMES[0].colors).map((name) => `--color-${name}`)]);
  expect(used.size).toBeGreaterThan(20);
  expect([...used].filter((name) => !known.has(name))).toEqual([]);
});

it("has signs in the toolbar that can be seen on every theme", () => {
  const signs = [...read(/tokens\.css$/).matchAll(/--color-tool-\w+: light-dark\((#\w{6}), (#\w{6})\)/g)];
  expect(signs).toHaveLength(7);
  for (const { dark, colors } of THEMES)
    for (const [, light, other] of signs)
      expect(contrast(readColor(dark ? other : light), readColor(colors.surface))).toBeGreaterThan(3);
});
