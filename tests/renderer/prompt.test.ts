import type { Terminal } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { THEMES } from "../../src/shared/defaults";

const { invoke, send, showError } = vi.hoisted(() => ({ invoke: vi.fn(), send: vi.fn(), showError: vi.fn() }));
vi.mock("../../src/renderer/state", () => ({ bridge: { invoke }, send, showError }));

import { type FieldState, Prompt } from "../../src/renderer/terminal/prompt";
import { typeInto } from "../../src/renderer/terminal/text";

/** An empty screen: the text of the prompt itself is not what these tests are about. */
const terminal = {
  buffer: { active: { baseY: 0, cursorY: 0, cursorX: 0, getLine: () => undefined } },
  registerMarker: () => ({ line: 0, isDisposed: false, dispose: () => undefined }),
} as unknown as Terminal;

/** An answer of the main process that the test gives when it wants to. */
function later<T>() {
  let give: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    give = resolve;
  });
  return { promise, give };
}

const settled = () => vi.advanceTimersByTimeAsync(0);

function start() {
  const states: FieldState[] = [];
  const inserted: string[] = [];
  const prompt = new Prompt(terminal, "tab", THEMES[0].colors, true, {
    field: (state) => states.push(state),
    insert: (text) => inserted.push(text),
    prepend: (text) => inserted.push(`${text} before`),
    text: () => "in the field",
    leave: () => undefined,
  });
  prompt.replayed();
  /** What the terminal does with a key that has not gone to the field. */
  const type = (keys: string) => {
    for (const key of keys) if (!prompt.hold(key)) send("termWrite", "tab", prompt.passes() + key);
  };
  const ask = () => {
    prompt.mark("D", ["0", "", "input"]);
    prompt.mark("A", ["input"]);
    prompt.mark("B", ["input"]);
  };
  return { prompt, states, inserted, type, ask, phase: () => states.at(-1)?.phase };
}

const submitted = () => invoke.mock.calls.filter(([method]) => method === "termSubmit").map(([, , text]) => text);
const written = () => send.mock.calls.map(([, , keys]) => keys).join("");

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", globalThis);
  invoke.mockReset().mockResolvedValue("");
  send.mockReset();
  showError.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a prompt with marks of the user's own", () => {
  const own = (prompt: Prompt) => {
    prompt.mark("D");
    prompt.mark("A");
    prompt.mark("B");
  };

  it("does not take the field away, and begins where that of the app begins", async () => {
    const { prompt, phase } = start();
    const begins = vi.spyOn(terminal, "registerMarker");
    prompt.mark("D", ["0", "", "input"]);
    prompt.mark("A", ["input"]);
    begins.mockClear();
    prompt.mark("A");
    expect(begins).not.toHaveBeenCalled();
    own(prompt);
    prompt.mark("B", ["input"]);
    await settled();
    expect(phase()).toBe("open");
    begins.mockRestore();
  });

  it("does not look like a new one when bash draws it again before its answer", async () => {
    const { prompt, inserted, phase } = start();
    // Only the last line of the prompt, without the mark of the app at its beginning.
    const drawEnd = () => {
      own(prompt);
      prompt.mark("B", ["input"]);
    };
    const draw = () => {
      prompt.mark("A", ["input"]);
      drawEnd();
    };
    const taken = later<string>();
    invoke.mockReturnValueOnce(taken.promise);
    prompt.mark("D", ["0", "", "input"]);
    draw();
    draw();
    drawEnd();
    expect(phase()).toBeUndefined();
    taken.give("typed ahead");
    await settled();
    expect(phase()).toBe("open");
    expect(prompt.shown()).toBe("typed ahead");
    expect(inserted).toEqual([]);
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("does not open the field between Enter and the start of the command", async () => {
    const { prompt, ask, phase } = start();
    ask();
    await settled();
    prompt.shown();
    prompt.submit("one");
    own(prompt);
    prompt.mark("B", ["input"]);
    await settled();
    expect(phase()).toBe("sent");
  });

  it("gets no field in another shell that has been started as a command", async () => {
    const { prompt, ask, phase } = start();
    ask();
    await settled();
    prompt.mark("C", ["1", "input"]);
    own(prompt);
    await settled();
    expect(phase()).toBe("closed");
    ask();
    await settled();
    expect(phase()).toBe("open");
  });
});

describe("a command of several lines", () => {
  it("gets its next field from a new prompt, not from one that bash draws again", async () => {
    const { prompt, ask, phase } = start();
    ask();
    await settled();
    prompt.shown();
    prompt.submit("if true; then");
    prompt.mark("E", ["input"]);
    prompt.mark("A", ["input"]);
    prompt.mark("B", ["input"]);
    expect(phase()).toBe("sent");
    prompt.mark("P", ["input"]);
    await settled();
    expect(phase()).toBe("open");
    prompt.shown();
    prompt.submit("fi");
    prompt.mark("E", ["input"]);
    prompt.mark("P", ["input"]);
    await settled();
    expect(phase()).toBe("sent");
    expect(prompt.hold("x")).toBe(false);
    prompt.mark("C", ["1", "input"]);
    ask();
    await settled();
    expect(phase()).toBe("open");
  });

  it("keeps its field when a hook of the user marks a command", async () => {
    const { prompt, ask, phase } = start();
    ask();
    await settled();
    prompt.mark("C");
    expect(phase()).toBe("open");
    prompt.mark("C", ["1", "input"]);
    expect(phase()).toBe("closed");
  });
});

describe("the way of the keys into the field", () => {
  it("gives text that comes late to the field of the next prompt", async () => {
    const { prompt, inserted, ask, phase } = start();
    const taken = later<string>();
    invoke.mockReturnValueOnce(taken.promise);
    ask();
    ask();
    await settled();
    expect(phase()).toBe("open");
    expect(prompt.shown()).toBe("");
    taken.give("typed ahead");
    await settled();
    expect(inserted).toEqual(["typed ahead before"]);
  });

  it("runs a whole line that is typed while the field opens", async () => {
    const { prompt, type, ask } = start();
    const taken = later<string>();
    invoke.mockReturnValueOnce(taken.promise);
    ask();
    type("'printed ' + 'once'\r");
    taken.give("$kept = 1; ");
    await settled();
    expect(prompt.shown()).toBe("");
    expect(submitted()).toEqual(["$kept = 1; 'printed ' + 'once'"]);
    expect(written()).toBe("");
  });

  it("runs a line whole whose beginning stood in the field before", async () => {
    const { prompt, type, ask } = start();
    ask();
    type("ho again\r");
    await settled();
    expect(prompt.shown("ec")).toBe("");
    expect(submitted()).toEqual(["echo again"]);
    expect(written()).toBe("");
  });

  it("keeps a line together that is being typed when the terminal is read anew and has a new shell", async () => {
    const { prompt, type, ask } = start();
    ask();
    await settled();
    prompt.shown();
    prompt.replays();
    prompt.replayed();
    type(" and more\r");
    expect(written()).toBe("in the field and more\r");
    ask();
    await settled();
    expect(prompt.shown()).toBe("");
  });

  it("gives what stood in the field back to the next one, and not to a program that asks something later", async () => {
    const { prompt, type, ask } = start();
    ask();
    await settled();
    prompt.shown();
    prompt.replays();
    prompt.replayed();
    await vi.advanceTimersByTimeAsync(2000);
    type("yes\r");
    expect(written()).toBe("yes\r");
    ask();
    await settled();
    expect(prompt.shown()).toBe("in the field");
  });

  it("puts an unfinished line into the field", async () => {
    const { prompt, type, ask, phase } = start();
    ask();
    type("ab");
    await settled();
    expect(phase()).toBe("open");
    type("x\u007fc");
    expect(prompt.shown()).toBe("abc");
    expect(prompt.hold("d")).toBe(false);
  });

  it("gives keys typed after Enter to the shell only after the command", async () => {
    const { prompt, type, ask } = start();
    ask();
    await settled();
    prompt.shown();
    const run = later<string>();
    invoke.mockReturnValueOnce(run.promise);
    prompt.submit("first");
    type("second\r");
    expect(written()).toBe("");
    run.give("");
    await settled();
    expect(written()).toBe("second\r");
    expect(prompt.hold("x")).toBe(false);
  });

  it("keeps a line together that is begun right at the end of a short command", async () => {
    const { prompt, type, ask, phase } = start();
    ask();
    await settled();
    prompt.shown();
    prompt.submit("short");
    await settled();
    prompt.mark("C", ["1", "input"]);
    await vi.advanceTimersByTimeAsync(100);
    prompt.wasTyped();
    const taken = later<string>();
    invoke.mockReturnValueOnce(taken.promise);
    ask();
    // The field of the short command would have gone at this moment.
    await vi.advanceTimersByTimeAsync(100);
    type("laude logs x\r");
    taken.give("c");
    await settled();
    expect(phase()).toBe("open");
    prompt.shown();
    expect(submitted()).toEqual(["short", "claude logs x"]);
    expect(written()).toBe("");
  });

  it("keeps a line together if the next prompt comes before the answer about the command", async () => {
    const { prompt, type, ask, phase } = start();
    ask();
    await settled();
    prompt.shown();
    const answer = later<undefined>();
    invoke.mockReturnValueOnce(answer.promise);
    prompt.submit("short");
    type("ec");
    prompt.mark("C", ["1", "input"]);
    ask();
    expect(phase()).toBe("open");
    answer.give(undefined);
    await settled();
    type("h");
    // Only now the field is on the page.
    expect(prompt.shown()).toBe("ech");
    expect(written()).toBe("");
  });

  it("takes the field away if the shell runs a line typed ahead after a short command", async () => {
    const { prompt, ask, phase } = start();
    ask();
    await settled();
    prompt.shown();
    prompt.submit("short");
    await settled();
    prompt.wasTyped();
    const taken = later<string | null>();
    invoke.mockReturnValueOnce(taken.promise);
    ask();
    prompt.mark("C", ["1", "input"]);
    taken.give(null);
    await vi.advanceTimersByTimeAsync(200);
    expect(phase()).toBe("closed");
  });

  it("gives the keys to the program if the shell has gone on meanwhile", async () => {
    const { prompt, type, ask, phase } = start();
    const taken = later<string | null>();
    invoke.mockReturnValueOnce(taken.promise);
    ask();
    type("y");
    prompt.mark("C", ["1", "input"]);
    expect(written()).toBe("y");
    taken.give(null);
    await settled();
    expect(phase()).toBeUndefined();
    expect(prompt.hold("z")).toBe(false);
  });

  it("gives the keys back to the shell if it does not answer", async () => {
    const { type, ask } = start();
    invoke.mockRejectedValueOnce(new Error("no answer"));
    ask();
    type("abc");
    await settled();
    expect(written()).toBe("abc");
    expect(showError).toHaveBeenCalledOnce();
  });

  it("brings a command back that could not be run", async () => {
    const { prompt, ask, inserted } = start();
    ask();
    await settled();
    prompt.shown();
    invoke.mockRejectedValueOnce(new Error("busy"));
    prompt.submit("lost?");
    await settled();
    expect(inserted).toEqual(["lost?"]);
    expect(prompt.hold("x")).toBe(false);
  });

  it("leaves its text to the shell when it is switched off", async () => {
    const { prompt, ask, phase } = start();
    ask();
    await settled();
    prompt.shown();
    prompt.restyle(THEMES[0].colors, false);
    expect(phase()).toBe("closed");
    expect(invoke).toHaveBeenLastCalledWith("termSubmit", "tab", "in the field", false);
  });

  it("leaves the prompt of another shell inside of this one alone", async () => {
    const { prompt, ask, phase } = start();
    ask();
    await settled();
    prompt.shown();
    prompt.mark("C", ["1", "input"]);
    invoke.mockClear();
    for (const letter of ["D", "A", "B"]) prompt.mark(letter);
    await settled();
    expect(phase()).toBe("closed");
    expect(invoke).not.toHaveBeenCalled();
    expect(prompt.hold("x")).toBe(false);
  });

  it("opens a new field for every prompt", async () => {
    const { prompt, states, ask } = start();
    ask();
    await settled();
    prompt.shown();
    prompt.submit("one");
    prompt.mark("C", ["1", "input"]);
    ask();
    await settled();
    const ids = states.filter(({ phase }) => phase === "open").map(({ id }) => id);
    expect(new Set(ids).size).toBe(2);
  });
});

describe("typeInto", () => {
  it("takes a paste as text and no other key", () => {
    expect(typeInto("a", ["\u001b[200~b\r\nc\u001b[201~", "\u001b[A", "d"]).text).toBe("ab\ncd");
    expect(typeInto("", ["one\rtwo"])).toEqual({ text: "one\ntwo", entered: false, rest: [] });
  });

  it("gives up the line with Ctrl+C and stops at Enter", () => {
    expect(typeInto("old", ["x", "\u0003", "😀", "\u007f", "n", "\r", "m"])).toEqual({
      text: "n",
      entered: true,
      rest: ["m"],
    });
  });
});
