import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";
import { CHAT_LOOK } from "../../src/shared/chat-look";
import { THEMES } from "../../src/shared/defaults";
import { contrast, mix, readColor } from "./contrast";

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

/** Selectors with a neighbour that is named by no class: `* + *`, `:checked + span`, `li { & + & }`. */
function vagueNeighbours(css: string): string[] {
  const found: string[] = [];
  /** For every open block, whether `&` in it has a class. */
  const open: boolean[] = [];
  const hasClass = (compound: string) => compound.includes(".") || (compound.includes("&") && (open.at(-1) ?? false));
  for (const [, before, end] of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{};]*)([{};])/g)) {
    const selector = before.trim();
    if (end === "}") open.pop();
    if (end !== "{") continue;
    if (selector.startsWith("@")) {
      open.push(open.at(-1) ?? false);
      continue;
    }
    // `2n + 1` is no neighbour.
    const plain = selector.replace(/\(\s*-?\d*n\s*[+-]\s*\d+\s*\)/g, "");
    const neighbours = [...plain.matchAll(/[+~]\s*([^\s>+~,]+)/g)].map(([, compound]) => compound);
    if (!neighbours.every(hasClass)) found.push(selector);
    const ends = plain.split(",").map(
      (one) =>
        one
          .trim()
          .split(/[\s>+~]+/)
          .at(-1) ?? "",
    );
    open.push(ends.every(hasClass));
  }
  return found;
}

it("names every neighbour in a selector by its class", () => {
  // Otherwise the browser works out a whole conversation anew with every part of an answer: 0.1 s in a long one.
  const vague = ["* + * {}", ".a > :checked + span {}", "li { & + & {} }", ".a > li { @media print { & ~ & {} } }"];
  for (const css of vague) expect(vagueNeighbours(css), css).toHaveLength(1);
  const exact = [".a + .b {}", ".a { & + & {} }", ".a:has(+ .b) > i {}", "i:nth-child(2n + 1) {}", "/* * + * */ i {}"];
  for (const css of exact) expect(vagueNeighbours(css), css).toEqual([]);
  expect(vagueNeighbours(read(/\.css$/))).toEqual([]);
});

it("has words that can be read on and in every colour of the own messages, and links as well", () => {
  const named = new Map(
    [...read(/tokens\.css$/).matchAll(/(--color-[\w-]+): light-dark\((#\w{6}), (#\w{6})\)/g)].map(
      ([, name, light, dark]) => [name, [light, dark]],
    ),
  );
  const chosen = [...read(/chat-look\.css$/).matchAll(/--color-mine: var\((--color-[\w-]+)\)/g)].map(
    ([, name]) => name,
  );
  expect(chosen).toHaveLength(CHAT_LOOK.chatMineColor.length);
  for (const { name: theme, dark, colors } of THEMES) {
    const [text, background] = [readColor(colors.text), readColor(colors.background)];
    const colorOf = (name: string) => readColor(named.get(name)?.[dark ? 1 : 0] ?? colors.text);
    for (const name of chosen) {
      const where = `${theme} ${name}`;
      expect(contrast(text, mix(colorOf(name), background, 0.15)), where).toBeGreaterThan(4.5);
      expect(contrast(mix(colorOf(name), text, 0.6), background), where).toBeGreaterThan(4.5);
    }
    expect(contrast(colorOf("--color-tool-blue"), background), theme).toBeGreaterThan(4.5);
  }
});

it("has colours for the text of chats that can be read on every theme", () => {
  const named = new Map(
    [...read(/tokens\.css$/).matchAll(/(--color-[\w-]+): light-dark\((#\w{6}), (#\w{6})\)/g)].map(
      ([, name, light, dark]) => [name, { light, dark }],
    ),
  );
  for (const { name: theme, dark, colors } of THEMES)
    for (const name of ["strong", "heading", "tool-violet", "tool-blue", "code"]) {
      const color = named.get(`--color-${name}`);
      // Code stands on a plate of its own.
      const behind = name === "code" ? colors.surface : colors.background;
      const seen = contrast(readColor((dark ? color?.dark : color?.light) ?? ""), readColor(behind));
      expect(seen, `${theme} ${name}`).toBeGreaterThan(4.5);
    }
});

it("has signs in the toolbar that can be seen on every theme", () => {
  const signs = [...read(/tokens\.css$/).matchAll(/--color-tool-\w+: light-dark\((#\w{6}), (#\w{6})\)/g)];
  expect(signs).toHaveLength(7);
  for (const { dark, colors } of THEMES)
    for (const [, light, other] of signs)
      expect(contrast(readColor(dark ? other : light), readColor(colors.surface))).toBeGreaterThan(3);
});
