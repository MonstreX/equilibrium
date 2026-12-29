import type { ThemedToken } from "shiki";
import { describe, expect, it } from "vitest";
import { editorText, indented, indentOf, keepColours, newLine } from "../../src/renderer/files/editing";
import type { Change } from "../../src/renderer/files/rows";

/** `|` is the caret, two of them hold the selection. */
function at(marked: string) {
  const from = marked.indexOf("|");
  const to = marked.lastIndexOf("|");
  const text = marked.replaceAll("|", "");
  return { text, from, to: to === from ? from : to - 1 };
}
const result = (marked: string, change: Change | null) => {
  const { text } = at(marked);
  if (!change) return text;
  return text.slice(0, change.from) + change.text + text.slice(change.to);
};

describe("keys in the editor", () => {
  it("begin a new line where the line before begins", () => {
    expect(newLine(at("\tif (x) {|")).text).toBe("\n\t");
    expect(newLine(at("a\n    b| c")).text).toBe("\n    ");
    expect(newLine(at("  |  a")).text).toBe("\n  ");
    expect(newLine(at("|a")).text).toBe("\n");
  });

  it("indent as the file does", () => {
    expect(indentOf("a\n\tb\n  c")).toBe("\t");
    expect(indentOf("a:\n    b:\n        c")).toBe("    ");
    expect(indentOf("/*\n * x\n */\na\n  b")).toBe("  ");
    expect(indentOf("plain")).toBe("  ");
  });

  it("move every selected line, and replace nothing", () => {
    expect(result("a|b", indented(at("a|b")))).toBe("a b");
    expect(result("ab|c", indented(at("ab|c")))).toBe("ab  c");
    const lines = "x\na|a\n\nbb\n|c";
    expect(result(lines, indented(at(lines)))).toBe("x\n  aa\n\n  bb\nc");
  });
});

describe("editorText", () => {
  it("has one kind of line ends", () => {
    expect(editorText("a\r\nb\rc\n")).toBe("a\nb\nc\n");
  });
});

describe("keepColours", () => {
  const word = (content: string, offset: number): ThemedToken => ({ content, offset, color: `#${content}` });
  const known = {
    lines: ["let a", "let b", "end"],
    tokens: [[word("let", 0), word(" a", 3)], [word("let", 6), word(" b", 9)], [word("end", 12)]],
  };
  const words = (lines: string[]) => keepColours(known, lines).map((line) => line?.map(({ content }) => content));

  it("keeps those of unchanged lines, also when lines come or go before them", () => {
    expect(keepColours(known, known.lines)).toEqual(known.tokens);
    expect(words(["let a", "new", "let b", "end"])).toEqual([["let", " a"], undefined, ["let", " b"], ["end"]]);
    expect(words(["let a", "end"])).toEqual([["let", " a"], ["end"]]);
  });

  it("keeps the colours of a line up to its change, and all of its text", () => {
    expect(words(["let a", "let bc", "end"])[1]).toEqual(["let", " b", "c"]);
    expect(words(["let a", "leet b", "end"])[1]).toEqual(["leet b"]);
    expect(words(["let a", "", "end"])[1]).toEqual([""]);
  });
});
