import { describe, expect, it } from "vitest";
import { commentLanguageOf } from "../../src/renderer/code/language";
import { commandOf, commented, keyName } from "../../src/renderer/files/commands";
import { findAll, nextMatch, replacedAll, rowPlace } from "../../src/renderer/files/find";
import type { Change } from "../../src/renderer/files/rows";

/** `|` is the caret, two of them hold the selection. */
function at(marked: string) {
  const from = marked.indexOf("|");
  const to = marked.lastIndexOf("|");
  return { text: marked.replaceAll("|", ""), from, to: to === from ? from : to - 1 };
}

function after(marked: string, change: Change | null): string {
  if (!change) return marked;
  const { text } = at(marked);
  const changed = text.slice(0, change.from) + change.text + text.slice(change.to);
  const caret = change.from + change.text.length;
  const [from, to] = change.select ?? [caret, caret];
  expect(from).toBeLessThanOrEqual(to);
  expect(to).toBeLessThanOrEqual(changed.length);
  const start = `${changed.slice(0, from)}|`;
  return from === to ? start + changed.slice(from) : `${start}${changed.slice(from, to)}|${changed.slice(to)}`;
}

/** The text after a key, with the selection. */
const press = (key: string, marked: string, language = "ts") =>
  after(marked, commandOf(key)?.(at(marked), language) ?? null);

describe("Tab and Shift+Tab", () => {
  it("move the selected rows there and back, and the same text stays selected", () => {
    expect(press("Tab", "x\n|aa\n  bb|\ncc")).toBe("x\n|  aa\n    bb|\ncc");
    expect(press("Shift+Tab", "x\n|  aa\n    bb|\ncc")).toBe("x\n|aa\n  bb|\ncc");
    expect(press("Shift+Tab", "  a|a\n  b|b")).toBe("a|a\nb|b");
    expect(press("Tab", "|aa|\n  b")).toBe("|  aa|\n  b");
  });

  it("leave the row alone at whose start the selection ends", () => {
    expect(press("Tab", "|a\nb\n|c")).toBe("|  a\n  b\n|c");
    expect(press("Shift+Tab", "|  a\n  b\n|  c")).toBe("|a\nb\n|  c");
  });

  it("move the row of the caret to the left from any place in it", () => {
    expect(press("Shift+Tab", "  let a|;")).toBe("let a|;");
    expect(press("Shift+Tab", "|  a")).toBe("|a");
    expect(press("Shift+Tab", "   |a\n  b")).toBe("  |a\n  b");
    expect(press("Shift+Tab", "\t\ta|")).toBe("\ta|");
    expect(press("Shift+Tab", "a|")).toBe("a|");
  });

  it("put spaces up to the next stop, and tabs into a file with tabs", () => {
    expect(press("Tab", "|a")).toBe("  |a");
    expect(press("Tab", "a|\n    b\n")).toBe("a   |\n    b\n");
    expect(press("Tab", "a|\n\tb")).toBe("a\t|\n\tb");
    expect(press("Tab", "a|b|c")).toBe("a |c");
  });
});

describe("other keys for rows", () => {
  it("Ctrl+] and Ctrl+[ move the row wherever the caret is", () => {
    expect(press("Ctrl+BracketRight", "ab|c")).toBe("  ab|c");
    expect(press("Ctrl+BracketLeft", "  ab|c")).toBe("ab|c");
  });

  it("Backspace takes a whole indent, and leaves the rest to the browser", () => {
    expect(press("Backspace", "    |a\n  b")).toBe("  |a\n  b");
    expect(press("Backspace", "   |a\n  b")).toBe("  |a\n  b");
    for (const other of ["a  |", " |a", "|a", "  |  |a"]) expect(commandOf("Backspace")?.(at(other), "ts")).toBeNull();
  });

  it("Alt with the arrows moves rows", () => {
    expect(press("Alt+ArrowUp", "a\nb|b\nc")).toBe("b|b\na\nc");
    expect(press("Alt+ArrowDown", "a|a\nb\nc")).toBe("b\na|a\nc");
    expect(press("Alt+ArrowDown", "|a\nb\n|c")).toBe("c\n|a\nb|");
    expect(press("Alt+ArrowUp", "a|\nb")).toBe("a|\nb");
    expect(press("Alt+ArrowDown", "a\nb|")).toBe("a\nb|");
  });

  it("Shift+Alt with the arrows copies rows", () => {
    expect(press("Shift+Alt+ArrowDown", "a|a\nb")).toBe("aa\na|a\nb");
    expect(press("Shift+Alt+ArrowUp", "a|a\nb")).toBe("a|a\naa\nb");
  });

  it("Ctrl+Shift+K deletes rows and keeps the column", () => {
    expect(press("Ctrl+Shift+KeyK", "aaa\nbb|b\nc")).toBe("aaa\nc|");
    expect(press("Ctrl+Shift+KeyK", "aaa\nb|bb")).toBe("a|aa");
    expect(press("Ctrl+Shift+KeyK", "a|a")).toBe("|");
  });

  it("Ctrl+L selects a row and then the next one", () => {
    expect(press("Ctrl+KeyL", "a|a\nbb\nc")).toBe("|aa\n|bb\nc");
    expect(press("Ctrl+KeyL", "|aa\n|bb\nc")).toBe("|aa\nbb\n|c");
    expect(press("Ctrl+KeyL", "a\nb|")).toBe("a\n|b|");
  });

  it("Ctrl+Enter and Ctrl+Shift+Enter open a row with the same indent", () => {
    expect(press("Ctrl+Enter", "  a|a\nb")).toBe("  aa\n  |\nb");
    expect(press("Ctrl+Shift+Enter", "  a|a\nb")).toBe("  |\n  aa\nb");
  });
});

describe("Ctrl+/", () => {
  it("makes a comment of the rows and takes it back", () => {
    const rows = "  |if (a) {\n\n    b|;";
    const comment = "  // |if (a) {\n\n  //   b|;";
    expect(press("Ctrl+Slash", rows)).toBe(comment);
    expect(press("Ctrl+Slash", comment)).toBe(rows);
    expect(press("Ctrl+Slash", " | a;")).toBe(" | // a;");
    expect(press("Ctrl+Slash", " | // a;")).toBe(" | a;");
    // One row without the mark: all of them get it.
    expect(press("Ctrl+Slash", "|// a\nb|")).toBe("|// // a\n// b|");
  });

  it("knows the marks of the language", () => {
    expect(press("Ctrl+Slash", "a|", "yaml")).toBe("# a|");
    expect(press("Ctrl+Slash", "<b>|</b>", "html")).toBe("<!-- <b>|</b> -->");
    expect(press("Ctrl+Slash", "<!-- <b>|</b> -->", "html")).toBe("<b>|</b>");
    expect(press("Ctrl+Slash", "|", "css")).toBe("/* | */");
    expect(commented(at("a|"), undefined)).toBeNull();
  });

  it("knows the word of a batch file in any case, but not as a part of another word", () => {
    expect(press("Ctrl+Slash", "echo a|", "bat")).toBe("REM echo a|");
    expect(press("Ctrl+Slash", "rem echo a|", "bat")).toBe("echo a|");
    expect(press("Ctrl+Slash", "REMOVE.exe x|", "bat")).toBe("REM REMOVE.exe x|");
    expect(press("Ctrl+Slash", "REM|", "bat")).toBe("|");
  });

  it("knows the mark of settings files, also of those that only borrow their colours", () => {
    expect(press("Ctrl+Slash", "; port=1|", commentLanguageOf("C:\\x\\php.ini"))).toBe("port=1|");
    for (const name of [".gitignore", "a/.editorconfig", "nginx.conf", "a.properties"]) {
      expect(press("Ctrl+Slash", "a|", commentLanguageOf(name)), name).toBe("# a|");
    }
    expect(commentLanguageOf("a.ts")).toBe("ts");
  });
});

it("moves and comments every row of a very long text", () => {
  const text = "  1,\n".repeat(190_000);
  const all = { text, from: 0, to: text.length };
  const [first, second] = [commandOf("Tab"), commandOf("Shift+Tab")].map((command) => command?.(all, "ts"));
  expect(first?.text.slice(0, 12)).toBe("    1,\n    1");
  expect(second?.text.slice(0, 6)).toBe("1,\n1,\n");
  expect(commented(all, "ts")?.text.slice(0, 8)).toBe("  // 1,\n");
});

it("names keys by their place on the keyboard", () => {
  const key = { code: "KeyK", ctrlKey: true, shiftKey: true, altKey: false, metaKey: false };
  expect(keyName(key)).toBe("Ctrl+Shift+KeyK");
  expect(keyName({ ...key, code: "NumpadEnter", shiftKey: false })).toBe("Ctrl+Enter");
  expect(keyName({ ...key, metaKey: true })).toBe("");
  // The right Alt types signs such as [ and /.
  expect(commandOf(keyName({ ...key, code: "BracketLeft", shiftKey: false, altKey: true }))).toBeUndefined();
});

describe("search in the editor", () => {
  it("takes signs as they are, and the case only when asked to", () => {
    expect(findAll("a.b A.B axb", "a.b", false)).toEqual([0, 4]);
    expect(findAll("a.b A.B axb", "a.b", true)).toEqual([0]);
    expect(findAll("aaa", "", false)).toEqual([]);
  });

  it("goes round at the ends", () => {
    expect([0, 1, 5, 9].map((place) => nextMatch([1, 5], place, false))).toEqual([0, 0, 1, 0]);
    expect([9, 5, 1].map((place) => nextMatch([1, 5], place, true))).toEqual([1, 0, 1]);
  });

  it("replaces everything in one step", () => {
    expect(replacedAll("x a b a y", [2, 6], 1, "cc")).toEqual({ text: "cc b cc", from: 2, to: 7 });
  });

  it("finds the start of a row", () => {
    expect([0, 1, 2, 3, 99].map((row) => rowPlace("a\nbb\nc", row))).toEqual([0, 0, 2, 5, 5]);
  });
});
