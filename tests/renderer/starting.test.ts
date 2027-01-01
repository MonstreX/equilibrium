import { expect, it, vi } from "vitest";
import { Starting } from "../../src/renderer/terminal/starting";

/** A terminal with these lines; `write` says that output has been drawn, `press` that a key was pressed. */
function screen(lines: string[], baseY = 0) {
  const heard = new Map<string, () => void>();
  const on = (name: string) => (listener: () => void) => {
    heard.set(name, listener);
    return { dispose: () => heard.delete(name) };
  };
  const active = { baseY, getLine: (row: number) => ({ translateToString: () => lines[row] ?? "" }) };
  const terminal = { rows: 3, buffer: { active }, onWriteParsed: on("write"), onKey: on("press") };
  const tell = vi.fn();
  const starting = new Starting(terminal as never, tell);
  return { lines, tell, starting, write: () => heard.get("write")?.(), press: () => heard.get("press")?.(), heard };
}

it("waits for words of the shell and not for orders of the console", () => {
  const { lines, tell, write, heard } = screen(["", "  "]);
  write();
  expect(tell).not.toHaveBeenCalled();
  lines[1] = "C:\\>";
  write();
  expect(tell.mock.calls).toEqual([[true]]);
  expect(heard.size).toBe(0);
});

it("waits once more for a shell that is started again", () => {
  const { lines, tell, starting, write } = screen(["C:\\>"]);
  write();
  lines.length = 0;
  starting.again();
  write();
  expect(tell.mock.calls).toEqual([[true], [false]]);
  lines[0] = "C:\\>";
  write();
  expect(tell.mock.calls).toEqual([[true], [false], [true]]);
});

it("counts words that have been scrolled away", () => {
  const { tell, write } = screen([], 5);
  write();
  expect(tell.mock.calls).toEqual([[true]]);
});

it("ends with a key, since a prompt may be empty, and with the terminal", () => {
  const first = screen([]);
  first.press();
  expect(first.tell.mock.calls).toEqual([[true]]);
  const second = screen([]);
  second.starting.dispose();
  expect(second.heard.size).toBe(0);
  expect(second.tell).not.toHaveBeenCalled();
});
