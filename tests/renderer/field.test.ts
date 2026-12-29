import type { IBuffer, IBufferLine } from "@xterm/xterm";
import { describe, expect, it, vi } from "vitest";
import { THEMES } from "../../src/shared/defaults";
import type { Key } from "../../src/shared/keys";
import { panePlaces, withPane } from "../../src/shared/panes";

vi.hoisted(() => {
  vi.stubGlobal("window", { ade: { invoke: vi.fn() }, matchMedia: () => ({ matches: true }) });
});

import type { FieldAction } from "../../src/renderer/keys";
import { fieldAction, paneAction } from "../../src/renderer/keys";
import { isBlank, paletteColor, readRuns, textBetween } from "../../src/renderer/terminal/cells";
import { FieldActions } from "../../src/renderer/terminal/field-actions";
import { applyCompletion, findCommands, HistoryWalk, uniqueLast } from "../../src/renderer/terminal/history";
import { paneAt } from "../../src/renderer/terminal/pane-actions";
import { screenOffset } from "../../src/renderer/terminal/placing";
import type { TerminalSession } from "../../src/renderer/terminal/session";
import { duration } from "../../src/renderer/terminal/text";
import { fontStack } from "../../src/renderer/theme";

const NONE = { ctrlKey: false, shiftKey: false, altKey: false, metaKey: false };
const press = (key: string, more: Partial<Key> = {}) => ({ ...NONE, key, code: key, ...more });

describe("keys of the input field", () => {
  const empty = { text: "", from: 0, to: 0 };
  const lines = { text: "one\ntwo", from: 5, to: 5 };

  it("enter the command, and with Shift a new line", () => {
    expect(fieldAction(press("Enter"), lines)).toBe("submit");
    expect(fieldAction(press("Enter", { shiftKey: true }), lines)).toBeNull();
  });

  it("go through the history only from the first and the last line", () => {
    expect(fieldAction(press("ArrowUp"), lines)).toBeNull();
    expect(fieldAction(press("ArrowUp"), { ...lines, from: 2, to: 2 })).toBe("older");
    expect(fieldAction(press("ArrowDown"), lines)).toBe("newer");
    expect(fieldAction(press("ArrowDown"), { ...lines, from: 2, to: 2 })).toBeNull();
  });

  it("copy a selection with Ctrl+C and give up the line without one", () => {
    const key = press("c", { code: "KeyC", ctrlKey: true });
    expect(fieldAction(key, lines)).toBe("cancel");
    expect(fieldAction(key, { ...lines, from: 1 })).toBe("copy");
  });

  it("leave the shell with Ctrl+D only from an empty field, and AltGr writes", () => {
    const key = press("d", { code: "KeyD", ctrlKey: true });
    expect(fieldAction(key, empty)).toBe("leaveShell");
    expect(fieldAction(key, lines)).toBeNull();
    expect(fieldAction({ ...key, altKey: true }, empty)).toBeNull();
  });
});

describe("panes", () => {
  it("have keys that need two others", () => {
    const split = press("d", { code: "KeyD", ctrlKey: true, shiftKey: true });
    expect(paneAction(split)).toBe("right");
    expect(paneAction({ ...split, shiftKey: false })).toBeNull();
    expect(paneAction({ ...split, altKey: true })).toBeNull();
    expect(paneAction(press("ArrowUp", { ctrlKey: true, altKey: true }))).toBe("toUp");
  });

  it("are found on the side the arrow shows", () => {
    // a | b
    // a | c
    const places = panePlaces(withPane(withPane("a", "a", "right", "b"), "b", "down", "c"));
    expect(paneAt(places, "b", "toLeft")).toBe("a");
    expect(paneAt(places, "b", "toDown")).toBe("c");
    expect(paneAt(places, "c", "toUp")).toBe("b");
    expect(paneAt(places, "a", "toDown")).toBeUndefined();
    expect(["b", "c"]).toContain(paneAt(places, "a", "toRight"));
  });
});

describe("the history in the field", () => {
  it("shows every command once, at its last use", () => {
    expect(uniqueLast(["a", "b", "a"])).toEqual(["b", "a"]);
  });

  it("is searched by all words", () => {
    const commands = ["git push", "npm run build", "GIT log", "git push"];
    expect(findCommands(commands, "git")).toEqual(["git push", "GIT log"]);
    expect(findCommands(commands, "  run  npm ")).toEqual(["npm run build"]);
    expect(findCommands(commands, "", 1)).toEqual(["git push"]);
  });

  it("goes back to what was being typed", async () => {
    const walk = new HistoryWalk();
    const load = vi.fn(async () => ["one", "two"]);
    expect(await walk.step(1, "draft", load)).toBeNull();
    expect(await walk.step(-1, "draft", load)).toBe("two");
    expect(await walk.step(-1, "two", load)).toBe("one");
    expect(await walk.step(-1, "one", load)).toBeNull();
    expect(await walk.step(1, "one", load)).toBe("two");
    expect(await walk.step(1, "two", load)).toBe("draft");
    expect(load).toHaveBeenCalledTimes(1);
    walk.end();
    expect(await walk.step(-1, "new", async () => null)).toBeNull();
  });

  it("counts every press while the commands are on their way", async () => {
    const walk = new HistoryWalk();
    const load = vi.fn(async () => ["one", "two", "three"]);
    expect(await Promise.all([walk.step(-1, "", load), walk.step(-1, "", load)])).toEqual(["three", "two"]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("puts nothing over a text that has been typed meanwhile", async () => {
    const walk = new HistoryWalk();
    const step = walk.step(-1, "", async () => ["old"]);
    walk.end();
    expect(await step).toBeNull();
  });

  it("asks again after a failure", async () => {
    const walk = new HistoryWalk();
    await expect(walk.step(-1, "", () => Promise.reject(new Error("silent")))).rejects.toThrow("silent");
    expect(await walk.step(-1, "", async () => ["one"])).toBe("one");
  });

  it("puts a completion in the middle of a line", () => {
    const completion = { from: 3, length: 2, names: ["src\\", "sites\\"] };
    expect(applyCompletion({ text: "cd s; ls", caret: 4 }, { ...completion, length: 1 }, 1)).toEqual({
      text: "cd sites\\; ls",
      caret: 9,
    });
  });
});

const { colors } = THEMES[0];
/** One letter for each cell; a wide one is followed by an empty half. */
function lineOf(text: string, wrapped = false, look: object = {}): IBufferLine {
  const cells = [...text].flatMap((sign) => (sign === "世" ? [sign, null] : [sign]));
  const no = () => false;
  const plain = { isFgRGB: no, isFgPalette: no, isBgRGB: no, isBgPalette: no, isInverse: no };
  const styles = { isBold: no, isItalic: no, isDim: no, isUnderline: no };
  return {
    length: cells.length,
    isWrapped: wrapped,
    getCell: (x: number) => ({
      ...plain,
      ...styles,
      getWidth: () => (cells[x] === null ? 0 : 1),
      getChars: () => (cells[x] === " " ? "" : (cells[x] ?? "")),
      ...(x < 2 ? look : {}),
    }),
    translateToString: (trim: boolean, from = 0, to = cells.length) => {
      const part = cells.slice(from, to).join("");
      return trim ? part.trimEnd() : part;
    },
  } as unknown as IBufferLine;
}

describe("the prompt read from the screen", () => {
  it("joins cells of one look", () => {
    const look = { isBold: () => true, isFgPalette: () => true, getFgColor: () => 2 };
    expect(readRuns(lineOf("PS a世>", false, look), 5, colors)).toEqual([
      { text: "PS", style: { color: colors.ansi[10], fontWeight: "bold" } },
      { text: " a世", style: {} },
    ]);
  });

  it("knows the 256 colours", () => {
    expect(paletteColor(1, colors)).toBe(colors.ansi[1]);
    expect(paletteColor(16, colors)).toBe("rgb(0 0 0)");
    expect(paletteColor(202, colors)).toBe("rgb(255 95 0)");
    expect(paletteColor(255, colors)).toBe("rgb(238 238 238)");
  });

  it("is blank only without a background", () => {
    expect(isBlank([{ text: "  ", style: {} }])).toBe(true);
    expect(isBlank([{ text: "  ", style: { backgroundColor: "red" } }])).toBe(false);
  });
});

it("copies output without the line ends of the screen", () => {
  const rows = [lineOf("a long "), lineOf("line   ", true), lineOf("next   "), lineOf("PS> ")];
  const buffer = { getLine: (y: number) => rows[y] } as unknown as IBuffer;
  expect(textBetween(buffer, 0, 3, 0)).toBe("a long line\nnext");
  expect(textBetween(buffer, 2, 9, 0)).toBe("next\nPS>");
});

it("puts the last row right above the field", () => {
  expect(screenOffset({ area: 500, field: 40, row: 18 }, 3)).toBe(406);
  expect(screenOffset({ area: 500, field: 40, row: 18 }, 30)).toBe(-80);
});

it("tells times shortly", () => {
  expect([-1, 0.0123, 0.9996, 9.94, 9.96, 59.6, 3725].map(duration)).toEqual([
    ...["0 ms", "12 ms", "1.0 s", "9.9 s", "10 s", "1 min 0 s", "1 h 2 min"],
  ]);
});

it("takes the usual fonts after those of the user, whatever is typed", () => {
  expect(fontStack("Fira Code", "Consolas, monospace")).toBe('"Fira Code", "Consolas", monospace');
  expect(fontStack(' "Consolas"; } , ', "Consolas, monospace")).toBe('"Consolas", monospace');
});

describe("Escape in the field", () => {
  it("begins the way through the history anew", async () => {
    const field = { value: "", focus: () => undefined, select: () => undefined, setSelectionRange: () => undefined };
    vi.stubGlobal("document", {
      execCommand: (_command: string, _ui: boolean, text: string) => {
        field.value = text;
      },
    });
    vi.mocked(window.ade.invoke).mockResolvedValue(["one", "two", "three"] as never);
    const { actions } = new FieldActions("tab", {} as TerminalSession, () => field as never, vi.fn());
    const textAfter = async (action: FieldAction) => {
      await actions[action]();
      return field.value;
    };
    expect(await textAfter("older")).toBe("three");
    expect(await textAfter("older")).toBe("two");
    expect(await textAfter("empty")).toBe("");
    expect(await textAfter("newer")).toBe("");
    expect(await textAfter("older")).toBe("three");
  });
});
