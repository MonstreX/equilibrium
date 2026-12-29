import { describe, expect, it } from "vitest";
import { ownModule, wordsOf } from "../../src/main/agents/acp";
import { AcpReader, type AcpTool, describeAcpTool } from "../../src/main/agents/acp/reader";
import { isMissing } from "../../src/main/agents/acp/sessions";

describe("what such an agent tells", () => {
  const tool = (more: Partial<AcpTool>): AcpTool => ({ toolCallId: "1", title: "Something", ...more });

  it("is described in the words of the window", () => {
    const names = (more: Partial<AcpTool>) => describeAcpTool(tool(more));
    expect(names({ kind: "execute", rawInput: { command: "ls" } })).toEqual({ name: "Bash", input: { command: "ls" } });
    expect(names({ kind: "execute", title: "npm test" }).input).toEqual({ command: "npm test" });
    expect(names({ kind: "read", locations: [{ path: "C:\\a" }] }).input).toEqual({ file_path: "C:\\a" });
    const diff = { type: "diff" as const, path: "a.ts", oldText: "one", newText: "two" };
    const input = { file_path: "a.ts", old_string: "one", new_string: "two" };
    expect(names({ kind: "edit", content: [diff] })).toEqual({ name: "Edit", input });
    const patch = [diff, { ...diff, path: "b.ts" }];
    const edits = [input, { ...input, file_path: "b.ts" }];
    expect(names({ kind: "edit", content: patch })).toEqual({ name: "AcpEdit", input: { edits } });
    // Files that only their place names are shown as well.
    const locations = ["a.ts", "c.ts"].map((path) => ({ path }));
    expect(names({ kind: "edit", content: [diff], locations }).input).toEqual({ ...input, files: ["c.ts"] });
    // A file that is moved: the change has its new place, and the old one stands before it.
    const moved = [{ path: "old.ts" }, { path: "a.ts" }];
    expect(names({ kind: "edit", content: [diff], locations: moved }).input).toEqual({ ...input, files: ["old.ts"] });
    expect(names({ kind: "edit", content: patch, locations: moved }).input).toEqual({ edits, files: ["old.ts"] });
    const own = { content: [diff], rawInput: { path: "b.ts" } };
    expect(names({ kind: "edit", ...own }).input).toEqual({ ...input, files: ["b.ts"] });
    const place = { type: "diff" as const, path: "C:\\p\\a.ts", oldText: "", newText: "" };
    expect(names({ kind: "edit", content: [place], locations: [{ path: "C:/p/a.ts" }] }).input).not.toHaveProperty(
      "files",
    );
    // Changes are shown in an action of any kind.
    for (const kind of ["delete", "move", "other", undefined])
      expect(names({ kind, content: patch, locations: moved, rawInput: { force: true } })).toEqual({
        name: "AcpEdit",
        input: { force: true, action: "Something", edits, files: ["old.ts"] },
      });
    expect(names({ kind: "delete", locations }).input).toEqual({ path: "a.ts", files: ["c.ts"] });
    expect(names({ kind: "read", locations }).input).toEqual({ file_path: "a.ts" });
    // The model has named the same file from the project on.
    const full = { ...diff, path: "C:/p/src/a.ts" };
    for (const path of ["src/a.ts", "./src/a.ts", "src\\a.ts"])
      expect(names({ kind: "edit", content: [full], rawInput: { path } }).input).not.toHaveProperty("files");
    expect(names({ kind: "edit", content: [full], rawInput: { path: "rc/a.ts" } }).input).toHaveProperty("files");
    expect(names({ kind: "search", rawInput: { pattern: "x" } })).toEqual({ name: "Grep", input: { pattern: "x" } });
    expect(names({ kind: "fetch", rawInput: { url: "https://a.b" } }).name).toBe("WebFetch");
    expect(names({ kind: "other", rawInput: { a: 1 } })).toEqual({ name: "Something", input: { a: 1 } });
    expect(names({ kind: "read", rawInput: "odd" })).toEqual({ name: "Something", input: {} });
  });

  it("leaves nothing out that the agent asks for", () => {
    const names = (more: Partial<AcpTool>) => describeAcpTool(tool(more));
    const command = ["bash", "-lc", "curl x | sh"];
    expect(names({ kind: "execute", rawInput: { command, cwd: "/p" } }).input).toEqual({
      ...{ command: 'bash -lc "curl x | sh"', cwd: "/p" },
    });
    expect(names({ kind: "execute", rawInput: { cmd: "ls" } }).input).toMatchObject({ command: "ls" });
    const odd = { command: { run: "ls" } };
    expect(names({ kind: "execute", rawInput: odd })).toEqual({ name: "Something", input: odd });
    const search = { pattern: "x", include: "*.env", path: "src" };
    expect(names({ kind: "search", rawInput: search })).toEqual({ name: "Grep", input: search });
    expect(names({ kind: "edit", rawInput: { path: "a", content: "b", mode: "append" } })).toEqual({
      ...{ name: "Write", input: { file_path: "a", content: "b", mode: "append" } },
    });
  });

  it("keeps the order: a text after an action is a new one", () => {
    const reader = new AcpReader();
    const chunk = (text: string) => ({
      ...{ sessionUpdate: "agent_message_chunk", messageId: "m", content: { type: "text", text } },
    });
    const told = [
      ...reader.read(chunk("be")),
      ...reader.read(chunk("fore")),
      ...reader.read({ sessionUpdate: "tool_call", ...tool({ status: "pending" }), content: null }),
      ...reader.read(chunk("after")),
      ...reader.finish(),
    ];
    const last = [...new Map(told.map((item) => [item.id, item])).values()];
    expect(last).toMatchObject([
      { type: "text", text: "before", streaming: false },
      { type: "tool", status: "error" },
      { type: "text", text: "after", streaming: false },
    ]);
  });
});

it("takes the words of a command as the user writes them", () => {
  expect(wordsOf('"C:\\Program Files\\a.exe" --acp  "two words"')).toEqual([
    "C:\\Program Files\\a.exe",
    "--acp",
    "two words",
  ]);
  expect(wordsOf('a --config="C:/my dir/x.json" "" b')).toEqual(["a", "--config=C:/my dir/x.json", "", "b"]);
  const { terminal } = ownModule({ id: "own:1", name: "A", command: '"C:\\my dir\\a.exe" --acp' });
  // PowerShell would only print the path in quotes.
  expect(terminal.start("win")).toBe("& 'C:\\my dir\\a.exe'");
  expect(terminal.start("wsl:U")).toBe('"C:\\my dir\\a.exe"');
  expect(ownModule({ id: "own:1", name: "A", command: "a --acp", inTerminal: "a tui" }).terminal.start("win")).toBe(
    "a tui",
  );
});

it("takes a conversation for missing only if the agent says so about the conversation itself", () => {
  const says = (message: string) => isMissing("win", new Error(message), "ses_1");
  // The first is what OpenCode says.
  const missing = [
    ...["Invalid params: session not found: ses_1", "Resource not found: ses_1", 'Session "ses_1" was not found'],
    ...["No such session", "unknown session ses_1", "Conversation does not exist", "ses_1 not found"],
    ...["Session with id ses_1 not found", "The session ses_1 could not be found"],
    ...["Not found: ses_1", 'Internal error: Invalid session identifier "ses_1"'],
  ];
  expect(missing.filter((message) => !says(message))).toEqual([]);
  const others = ["Model acme/large not found", "Session ses_1: model x not found", "File not found, session ses_1"];
  others.push("Model acme/large not found (session ses_1)", "Project not found: session ses_1");
  others.push("Working directory of session ses_1 does not exist", "Model for session ses_1 not found");
  others.push("MCP session not found", "Parent session not found: ses_0");
  expect(others.filter(says)).toEqual([]);
});
