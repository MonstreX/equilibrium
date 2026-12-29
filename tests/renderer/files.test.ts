import { describe, expect, it, vi } from "vitest";
import { partsOf } from "../../src/renderer/code/highlight";
import { languageOf } from "../../src/renderer/code/language";
import { parsePatch, sideBySide } from "../../src/renderer/files/patch";

const invoke = vi.hoisted(() => vi.fn(async (_method: string, _tab: string, names: string[]) => names));
vi.mock("../../src/renderer/state", () => ({ bridge: { invoke }, useView: { getState: () => ({}) } }));
vi.mock("../../src/renderer/files/store", () => ({}));
const { fileNames, linkedFiles, linkFiles } = await import("../../src/renderer/terminal/files");

describe("parsePatch", () => {
  it("does not take a removed line for a header", () => {
    const text = [
      ...["diff --git a/q.sql b/q.sql", "index 1..2 100644", "--- a/q.sql", "+++ b/q.sql", "@@ -1,2 +1,2 @@ part"],
      ...["--- comment", "+++ comment", " same", "\\ No newline at end of file"],
    ].join("\n");
    expect(parsePatch(text)).toEqual([
      {
        ...{ path: "q.sql", state: "changed", binary: false },
        hunks: [
          {
            title: "part",
            lines: [
              { kind: "removed", text: "-- comment", old: 1 },
              { kind: "added", text: "++ comment", fresh: 1 },
              { kind: "same", text: "same", old: 2, fresh: 2 },
            ],
          },
        ],
      },
    ]);
  });

  it("does not add a line to a change that is cut", () => {
    const text = "diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1,9 +1,9 @@\n-old\n+new\n";
    expect(parsePatch(text)[0].hunks[0].lines.map(({ kind }) => kind)).toEqual(["removed", "added"]);
  });

  it("knows renamed, removed and binary files", () => {
    const text = [
      ...["diff --git a/old b/new", "similarity index 100%", "rename from old", "rename to new"],
      ...["diff --git a/x y b/x y", "deleted file mode 100644", "--- a/x y\t", "+++ /dev/null", "@@ -1 +0,0 @@", "-a"],
      ...["diff --git a/i.png b/i.png", "Binary files a/i.png and b/i.png differ", ""],
    ].join("\n");
    expect(parsePatch(text)).toMatchObject([
      { path: "new", oldPath: "old", state: "renamed" },
      { path: "x y", state: "removed", hunks: [{ lines: [{ kind: "removed", text: "a" }] }] },
      { path: "i.png", binary: true, hunks: [] },
    ]);
  });
});

describe("sideBySide", () => {
  it("puts changed lines next to each other", () => {
    const line = (kind: "same" | "added" | "removed", text: string) => ({ kind, text });
    const rows = sideBySide([
      ...[line("same", "a"), line("removed", "b"), line("removed", "c"), line("added", "B")],
      ...[line("removed", "d"), line("added", "D"), line("added", "E")],
    ]);
    expect(rows.map(({ left, right }) => [left?.text, right?.text])).toEqual([
      ["a", "a"],
      ["b", "B"],
      ["c", undefined],
      ["d", "D"],
      [undefined, "E"],
    ]);
  });
});

describe("names of files in the output of a terminal", () => {
  const names = (text: string) => fileNames(text).map(({ path, line }) => (line ? `${path}#${line}` : path));

  it("are found with the number of the line", () => {
    expect(names("src/a.ts:12:5: error")).toEqual(["src/a.ts#12"]);
    expect(names("src/a.ts(7,3): error TS1")).toEqual(["src/a.ts#7"]);
    expect(names("C:\\x\\a.ts:3")).toEqual(["C:\\x\\a.ts#3"]);
    expect(names('at run (/home/me/a.js:1:2), "b.md".')).toEqual(["/home/me/a.js#1", "b.md"]);
  });

  it("are not addresses or plain words", () => {
    expect(names("see https://example.com/a.ts now")).toEqual([]);
    expect(names("Tests passed (12 of 14), 3:1")).toEqual([]);
  });

  it("may have brackets in them or no dot", () => {
    expect(names("app/[slug]/page.tsx:3:1 (x)")[0]).toBe("app/[slug]/page.tsx#3");
    expect(names("(app/(shop)/page.tsx:3)")[0]).toBe("app/(shop)/page.tsx#3");
    expect(names("Makefile:3: *** missing separator")).toEqual(["Makefile#3"]);
    expect(names("see LICENSE, Dockerfile")).toEqual(["LICENSE", "Dockerfile"]);
    expect(names('  File "C:\\x\\a.py", line 12, in run')[0]).toBe("C:\\x\\a.py#12");
  });

  it("are found in front of the line that a search has found", () => {
    expect(names('src/a.ts:12:import x from "y"')).toContain("src/a.ts#12");
    expect(names("src/a.ts:12:5:error")).toContain("src/a.ts#12");
    expect(names("C:\\x\\a.ts:3:text")).toContain("C:\\x\\a.ts#3");
  });

  it("may have spaces in them between quotes or behind the folder of the project", () => {
    expect(names("at run (C:\\My Projects\\app\\a.js:1:2)")[0]).toBe("C:\\My Projects\\app\\a.js#1");
    expect(names('open "E:\\my app\\a b.ts" now')[0]).toBe("E:\\my app\\a b.ts");
    expect(names('File "/home/me/my app/a.py", line 7')[0]).toBe("/home/me/my app/a.py#7");
    const [name] = fileNames("Error: e:\\My App\\src\\a.ts:12:5 - TS1", "E:\\my app");
    expect(name).toMatchObject({ path: "e:\\My App\\src\\a.ts", line: 12, start: 7 });
    expect(fileNames("in /home/me/My App/a.ts", "/home/me/my app")[0].path).toBe("/home/me/My");
  });

  it("may have a range of lines", () => {
    expect(names("see src/a.ts:12-15.")).toEqual(["src/a.ts#12"]);
    expect(names("src/a.ts:12:5-9")).toEqual(["src/a.ts#12"]);
  });

  it("may be addresses of files, but not of the web", () => {
    expect(names("at file:///E:/dev/app/src/a.ts:3:5")).toEqual(["E:/dev/app/src/a.ts#3"]);
    expect(names("at run (file:///home/me/a%20b.js:7:1)")).toContain("/home/me/a b.js#7");
    expect(names("file:///E:/100%/a.js")).toEqual(["E:/100%/a.js"]);
    expect(names("(https://example.com/a.ts:3)")).toEqual([]);
  });

  it("are known in all spellings of a project with spaces", () => {
    const first = (text: string, folder: string) => fileNames(text, folder)[0];
    for (const place of ["E:/my app", "e:\\My App", "/e/my app", "/mnt/e/my app"]) {
      const file = `${place}/src/a.ts`;
      for (const folder of ["E:\\my app", "/mnt/e/my app"]) {
        expect(first(`in ${file}:3:5 - error`, folder)).toMatchObject({ path: file, line: 3, start: 3 });
      }
    }
    expect(first("in /home/me/my app (1)/a.ts:3", "/home/me/my app (1)").path).toBe("/home/me/my app (1)/a.ts");
  });

  it("are looked for only near the row under the mouse, however long the line is", async () => {
    const all = Array.from({ length: 40_000 }, (_, index) => `f${index}.ts`).join(" ");
    const cols = 80;
    const getLine = vi.fn((y: number) => ({
      ...{ isWrapped: y > 0, length: cols },
      getCell: (x: number) => ({ getWidth: () => 1, getChars: () => all[y * cols + x] ?? "" }),
    }));
    let provider: { provideLinks(row: number, answer: (links?: { text: string }[]) => void): void } | undefined;
    const registerLinkProvider = (own: typeof provider) => {
      provider = own;
    };
    linkFiles({ cols, buffer: { active: { getLine } }, registerLinkProvider } as never, "t", "p");
    const row = 3000;
    const links = await new Promise<{ text: string }[] | undefined>((done) => provider?.provideLinks(row + 1, done));
    const shown = all.slice(row * cols, (row + 1) * cols).split(" ");
    expect(links?.map(({ text }) => text)).toEqual(expect.arrayContaining(shown.slice(1, -1)));
    expect(links?.length).toBeLessThanOrEqual(shown.length);
    expect(getLine.mock.calls.length).toBeLessThan(60);
  });

  it("are links only as a whole", () => {
    const found = fileNames("app/[slug]/page.tsx");
    const files = linkedFiles(
      found,
      found.map(({ path }) => path),
    );
    expect(files.map(({ file }) => file)).toEqual(["app/[slug]/page.tsx"]);
  });

  it("keep their place in the line", () => {
    const text = "in  src/a.ts:12, ok";
    const [{ start, end }] = fileNames(text);
    expect(text.slice(start, end)).toBe("src/a.ts:12");
  });
});

describe("partsOf", () => {
  it("divides a long text between its lines", () => {
    const code = Array.from({ length: 5000 }, (_, line) => `line ${line}`).join("\n");
    const parts = partsOf(`${code}\n`);
    expect(parts.length).toBeGreaterThan(3);
    expect(parts.join("\n")).toBe(`${code}\n`);
    expect(partsOf("")).toEqual([""]);
  });
});

describe("languageOf", () => {
  it("knows the language by the name of the file", () => {
    expect(languageOf("src/a.tsx")).toBe("tsx");
    expect(languageOf("C:\\x\\a.H")).toBe("c");
    expect(languageOf("Dockerfile")).toBe("docker");
    expect(languageOf("views/a.blade.php")).toBe("blade");
    expect(languageOf("a.constructor")).toBe("constructor");
  });
});
