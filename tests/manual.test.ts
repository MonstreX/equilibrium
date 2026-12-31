import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "..");
const MANUAL = join(ROOT, "docs", "manual");
const LANGUAGES = ["en", "ru"];

const pagesOf = (language: string) => readdirSync(join(MANUAL, language)).filter((name) => name.endsWith(".md"));
const read = (path: string) => readFileSync(path, "utf8");
const linesOf = (path: string) => read(path).split(/\r?\n/);
const linksOf = (path: string) => [...read(path).matchAll(/\]\(([^)\s]+)\)/g)].map(([, target]) => target);

/** The name GitHub gives to a heading in a link. */
const anchorsOf = (path: string) =>
  linesOf(path)
    .filter((line) => /^#+ /.test(line))
    .map((line) =>
      line
        .replace(/^#+ /, "")
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s_-]/gu, "")
        .replaceAll(" ", "-"),
    );

/** What the window says in a language. Names of modes stand only among the English texts. */
function textsOf(language: string): string {
  const folder = (name: string) => join(ROOT, "src", "shared", "texts", name);
  return [...new Set(["en", language])]
    .flatMap((name) => readdirSync(folder(name)).map((file) => read(join(folder(name), file))))
    .join("\n");
}

/** Headings and pictures of a page, without their words. */
const shapeOf = (path: string) => linesOf(path).flatMap((line) => line.match(/^#+ |^!\[|^\|---/)?.[0].trim() ?? []);

it("has the same pages in both languages, built in the same way", () => {
  expect(pagesOf("ru")).toEqual(pagesOf("en"));
  for (const page of pagesOf("en")) {
    expect([page, shapeOf(join(MANUAL, "ru", page))]).toEqual([page, shapeOf(join(MANUAL, "en", page))]);
  }
});

describe.each(LANGUAGES)("the manual in %s", (language) => {
  const pages = pagesOf(language).map((name) => join(MANUAL, language, name));

  it("has no link that leads nowhere", () => {
    const broken = pages.flatMap((page) =>
      linksOf(page)
        .filter((link) => !link.startsWith("https://"))
        .filter((link) => {
          const [file, anchor] = link.split("#");
          const target = file ? join(dirname(page), file) : page;
          return !existsSync(target) || (anchor !== undefined && !anchorsOf(target).includes(anchor));
        })
        .map((link) => `${page}: ${link}`),
    );
    expect(broken).toEqual([]);
  });

  it("names things as the window does", () => {
    const texts = textsOf(language);
    const unknown = pages.flatMap((page) =>
      linesOf(page)
        .flatMap((line) => [...line.matchAll(/\*\*([^*]+)\*\*/g)].map(([, label]) => label))
        .filter((label) => !texts.includes(label))
        .map((label) => `${page}: ${label}`),
    );
    expect(unknown).toEqual([]);
  });
});
