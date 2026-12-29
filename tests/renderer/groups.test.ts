import { describe, expect, it } from "vitest";
import { describeRun, groupRuns, isRun } from "../../src/renderer/chat/groups";
import { commandLanguage, readOutput } from "../../src/renderer/chat/output";
import type { ToolItem } from "../../src/renderer/chat/tools";
import type { ChatItem } from "../../src/shared/types";

const tool = (id: string, name = "Bash", status: ToolItem["status"] = "done"): ToolItem => ({
  ...{ id, type: "tool", name, input: {}, status },
});
const text = (id: string): ChatItem => ({ id, type: "text", text: id });
const thought = (id: string, streaming = false): ChatItem => ({ id, type: "thinking", text: id, streaming });
const asked = (id: string, answer?: "allowed" | "denied"): ChatItem => ({
  ...{ id, type: "permission", tool: "Bash", input: {}, answer },
});
const mine = (id: string, queued: boolean): ChatItem => ({ id, type: "user", text: id, queued });

/** `[a b]` is a folded run, `<a b>` one that shows its items. */
const shape = (items: ChatItem[], works = false) =>
  groupRuns(items, works)
    .map((one) => {
      if (!isRun(one)) return one.id;
      const ids = one.items.map(({ id }) => id).join(" ");
      return one.folds ? `[${ids}]` : `<${ids}>`;
    })
    .join(" ");

describe("actions that follow each other", () => {
  it("fold after the agent has said something or ended its turn", () => {
    const items = [text("t"), tool("a"), tool("b")];
    expect(shape(items, true)).toBe("t <a b>");
    expect(shape(items, false)).toBe("t [a b]");
    expect(shape([...items, text("u"), tool("c")], true)).toBe("t [a b] u <c>");
  });

  it("stay as they are if there is only one", () => {
    expect(shape([tool("a"), text("t"), thought("x"), tool("b")])).toBe("<a> t <x b>");
  });

  it("take the thoughts between them along", () => {
    expect(shape([thought("x"), tool("a"), thought("y"), tool("b")])).toBe("[x a y b]");
    expect(shape([tool("a"), tool("b"), thought("x", true)], true)).toBe("<a b x>");
  });

  it("do not hide what the user has to see", () => {
    expect(shape([tool("a"), tool("b"), asked("p"), tool("c"), tool("d")])).toBe("[a b] p [c d]");
    expect(shape([tool("a"), asked("p", "denied"), tool("b")])).toBe("<a> p <b>");
    expect(shape([tool("a"), asked("p", "allowed"), tool("b")])).toBe("[a p b]");
    expect(shape([tool("a"), tool("b"), tool("plan", "ExitPlanMode")])).toBe("[a b] plan");
  });

  it("stay open while one of them runs, also behind a message that waits", () => {
    expect(shape([tool("a"), tool("b", "Bash", "running"), text("t")], true)).toBe("<a b> t");
    expect(shape([tool("a"), tool("b"), mine("q", true)], true)).toBe("<a b> q");
    expect(shape([tool("a"), tool("b"), mine("q", false)], true)).toBe("[a b] q");
  });

  it("stay open behind a permission as long as the agent has said nothing after it", () => {
    const items = [tool("a"), tool("b"), asked("p", "denied"), tool("c", "Bash", "running")];
    expect(shape(items, true)).toBe("<a b> p <c>");
    expect(shape([tool("a"), tool("b"), asked("p")], true)).toBe("<a b> p");
    expect(shape([...items, text("t")], true)).toBe("[a b] p <c> t");
    expect(shape(items, false)).toBe("[a b] p <c>");
  });

  it("keep their number while they grow", () => {
    const [run] = groupRuns([tool("a")], true);
    const [longer] = groupRuns([tool("a"), tool("b"), tool("c")], true);
    expect(run.id).toBe(longer.id);
  });
});

describe("the line of folded actions", () => {
  const line = (...tools: ToolItem[]) => describeRun({ id: "r", items: tools, tools, folds: true });

  it("names their number and kinds, the most frequent first and unknown ones last", () => {
    const tools = [
      ...[tool("0", "mcp__x__y"), tool("1", "TodoWrite"), tool("2", "Read")],
      ...Array.from({ length: 5 }, (_, id) => tool(`c${id}`)),
      ...[tool("e", "Edit"), tool("w", "Write")],
    ];
    expect(line(...tools).text).toBe("10 actions: 5 commands, 2 edits, 1 read, 2 other");
    const many = Array.from({ length: 21 }, (_, id) => tool(`c${id}`));
    expect(line(...many).text).toBe("21 actions: 21 commands");
  });

  it("tells how many have failed", () => {
    expect(line(tool("a"), tool("b", "Bash", "error")).failed).toBe(1);
  });
});

describe("the text of an action", () => {
  it("takes a part of a file apart into numbers and code", () => {
    const read = readOutput("  9→fn main() {\n 10→}\n\n<system-reminder>x</system-reminder>", "C:\\p\\main.rs");
    expect(read).toEqual({
      ...{ text: "fn main() {\n}", numbers: ["9", "10"], language: "rs" },
      rest: "<system-reminder>x</system-reminder>",
    });
    expect(readOutput("1\ta: 1\n2\t", "a.yml")).toMatchObject({ text: "a: 1\n", numbers: ["1", "2"], language: "yml" });
  });

  it("goes on behind signs that end a line in other programs", () => {
    const read = readOutput("1\ta\r\n2\tb\u2028c\n3\td\re", "a.ts");
    expect(read).toMatchObject({ text: "a\r\nb\u2028c\nd\re", numbers: ["1", "2", "3"], rest: undefined });
  });

  it("leaves everything else as it is", () => {
    expect(readOutput("1\tnot a file", undefined)).toEqual({ text: "1\tnot a file", language: undefined });
    expect(readOutput("The file has been changed", "a.ts")).toMatchObject({ text: "The file has been changed" });
    expect(readOutput('{"a": 1}', undefined).language).toBe("json");
    expect(readOutput("{a}", undefined).language).toBeUndefined();
    expect(readOutput("diff --git a/x b/x\n+y", undefined).language).toBe("diff");
  });

  it("knows the shell of a command", () => {
    expect(commandLanguage("Bash", {})).toBe("bash");
    expect(commandLanguage("CodexCommand", { command: '"C:\\Windows\\powershell.exe" -Command ls' })).toBe(
      "powershell",
    );
    const newer = '"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command "ls"';
    expect(commandLanguage("CodexCommand", { command: newer })).toBe("powershell");
    const named = newer.replace("Program Files", "Users\\Josh Smith");
    expect(commandLanguage("CodexCommand", { command: named })).toBe("powershell");
    expect(commandLanguage("CodexCommand", { command: "pwsh -Command ls" })).toBe("powershell");
    expect(commandLanguage("CodexCommand", { command: '"C:\\Program Files\\Git\\bin\\bash.exe" -lc ls' })).toBe("bash");
    expect(commandLanguage("CodexCommand", { command: "bash -lc 'echo powershell'" })).toBe("bash");
    expect(commandLanguage("Read", { command: "x" })).toBeUndefined();
  });
});
