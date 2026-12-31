import { describe, expect, it } from "vitest";
import { fileLink, folderOf } from "../../src/renderer/chat/links";
import { withKeys } from "../../src/renderer/chat/pictures";
import {
  complete,
  infoPage,
  mention,
  pickCommands,
  resumeQuery,
  sideQuestion,
  tokenAt,
  withOwn,
} from "../../src/renderer/chat/suggest";
import { describeTool, diffLines, groupTools, otherInput, shortPath, toolDiffs } from "../../src/renderer/chat/tools";
import { resetTime } from "../../src/renderer/limits";

describe("what is typed before the caret", () => {
  it("is a command only at the very start", () => {
    expect(tokenAt("/rev", 4)).toEqual({ kind: "command", query: "rev", start: 0 });
    expect(tokenAt("see /rev", 8)).toBeNull();
    expect(tokenAt("/review now", 11)).toBeNull();
  });

  it("is a file after a space, but not inside an address", () => {
    expect(tokenAt("look at @src/m and", 14)).toEqual({ kind: "file", query: "src/m", start: 8 });
    expect(tokenAt("me@example", 10)).toBeNull();
  });

  it("is replaced by the choice", () => {
    const token = { kind: "file", query: "rea", start: 5 } as const;
    expect(mention("read me.md")).toBe('@"read me.md"');
    expect(complete("look @rea now", 9, token, "@readme.md")).toEqual({ text: "look @readme.md now", caret: 16 });
  });

  it("lists commands that start with the query first", () => {
    const names = (query: string) =>
      pickCommands([{ name: "code-review" }, { name: "review" }, { name: "clear" }], query).map(({ name }) => name);
    expect(names("re")).toEqual(["review", "code-review"]);
    expect(names("")).toEqual(["clear", "code-review", "review"]);
  });
});

describe("/resume", () => {
  it("is taken by the app, with the words to look for", () => {
    expect(resumeQuery("/resume")).toBe("");
    expect(resumeQuery(" /resume  my talk \n")).toBe("my talk");
    expect(resumeQuery("/resumed")).toBeNull();
    expect(resumeQuery("why /resume")).toBeNull();
    expect(resumeQuery("/resume a\nand b")).toBeNull();
  });

  it("is offered once, whether the agent knows it or not", () => {
    const names = (commands: { name: string }[]) => withOwn(commands, "claude").map(({ name }) => name);
    expect(names([])).toEqual(["resume", "status", "usage", "btw"]);
    expect(names([{ name: "clear" }, { name: "resume" }])).toEqual([...["resume", "status", "usage", "btw"], "clear"]);
    // This agent answers nothing beside the conversation.
    expect(withOwn([], "opencode").map(({ name }) => name)).toEqual(["resume", "status", "usage"]);
    // The conversations of a server cannot be looked for yet.
    expect(withOwn([], "opencode", false).map(({ name }) => name)).toEqual(["status", "usage"]);
  });
});

describe("/status and /usage", () => {
  it("open a page of the panel, anything more goes to the agent", () => {
    expect(infoPage("/usage")).toBe("usage");
    expect(infoPage(" /status \n")).toBe("status");
    expect(infoPage("/usage of this")).toBeNull();
    expect(infoPage("/usages")).toBeNull();
    expect(infoPage("what is /usage")).toBeNull();
  });
});

describe("/btw", () => {
  it("asks beside the conversation, and Codex knows it as /side too", () => {
    expect(sideQuestion("/btw what is\ndone? ", "claude")).toBe("what is\ndone?");
    expect(sideQuestion("/btw", "claude")).toBe("");
    expect(sideQuestion("/side why", "codex")).toBe("why");
    expect(sideQuestion("/side why", "claude")).toBeNull();
    expect(sideQuestion("/btwo why", "codex")).toBeNull();
    expect(sideQuestion("see /btw why", "claude")).toBeNull();
  });
});

describe("links to files", () => {
  it("count from the folder of the document", () => {
    expect(fileLink("api.md", "docs")).toEqual({ path: "docs/api.md" });
    expect(fileLink("../README.md#start", "docs")).toEqual({ path: "docs/../README.md" });
    expect(fileLink("a%20b.md", "")).toEqual({ path: "a b.md" });
    expect(fileLink("/home/me/a.md", "docs")).toEqual({ path: "/home/me/a.md" });
    expect(fileLink("C:\\p\\a.md", "docs")).toEqual({ path: "C:\\p\\a.md" });
    expect(fileLink("file:///C:/p/a.md", "docs")).toEqual({ path: "C:/p/a.md" });
  });

  it("may name a line", () => {
    expect(fileLink("src/a.ts:12", "")).toEqual({ path: "src/a.ts", line: 12 });
    expect(fileLink("src/a.ts:12:5", "")).toEqual({ path: "src/a.ts", line: 12 });
    expect(fileLink("a.ts#L7-L9", "")).toEqual({ path: "a.ts", line: 7 });
  });

  it("are no pages of the web, no places of the same text and no scripts", () => {
    for (const href of ["https://a.b/c.md", "mailto:a@b.c", "#part", "", "javascript:alert(1)", "file://host/a"]) {
      expect(fileLink(href, "docs"), href).toBeNull();
    }
  });

  it("know the folder of a path", () => {
    expect(["a.md", "docs/a.md", "C:\\p\\a.md"].map(folderOf)).toEqual(["", "docs", "C:\\p"]);
  });
});

describe("tools in the chat", () => {
  it("shortens only paths inside the project", () => {
    expect(shortPath("C:\\p\\src\\a.ts", "c:\\p")).toBe("src\\a.ts");
    expect(shortPath("C:\\p2\\a.ts", "C:\\p")).toBe("C:\\p2\\a.ts");
    expect(shortPath("/p/a.ts", "/p/")).toBe("a.ts");
    expect(shortPath("/p", "/p")).toBe("/p");
    expect(shortPath("/home/me/App/a.ts", "/home/me/app")).toBe("/home/me/App/a.ts");
  });

  it("describes known tools, tools of servers and unknown ones", () => {
    expect(describeTool("Read", { file_path: "/p/a.ts" }, "/p")).toEqual({ title: "Read", detail: "a.ts" });
    expect(describeTool("mcp__github__get_issue", { id: 1, repo: "x" }, "/p")).toEqual({
      title: "github: get_issue",
      detail: "x",
    });
    expect(describeTool("New", {}, "/p")).toEqual({ title: "New", detail: "" });
  });

  it("hides nothing of what the agent asks for", () => {
    expect(otherInput("Bash", { command: "ls" })).toBeNull();
    expect(otherInput("Bash", { command: "ls", run_in_background: true })).toEqual({ run_in_background: true });
    const edit = { file_path: "a", old_string: "b", new_string: "c" };
    expect(otherInput("Edit", { ...edit, replace_all: false })).toBeNull();
    expect(otherInput("Edit", { ...edit, replace_all: true })).toEqual({ replace_all: true });
    const remote = { command: "reboot", host: "server" };
    expect(otherInput("mcp__ssh__run", remote)).toEqual(remote);
    const open = { name: "x", private: false };
    expect(otherInput("mcp__github__create_repository", open)).toEqual(open);
    expect(otherInput("Bash", { command: "ls", sandbox: false })).toEqual({ sandbox: false });
  });

  it("puts actions into their subtask, also into one inside another", () => {
    const tool = (id: string, parentId?: string) =>
      ({ id, type: "tool", name: "Task", input: {}, status: "done", parentId }) as const;
    const { top, nested } = groupTools([tool("a"), tool("b", "a"), tool("c", "b"), tool("lost", "gone")]);
    expect(top.map(({ id }) => id)).toEqual(["a", "lost"]);
    expect([...nested].map(([id, items]) => [id, items.map((item) => item.id)])).toEqual([
      ["a", ["b"]],
      ["b", ["c"]],
    ]);
  });

  it("tells two equal pictures apart", () => {
    const image = { mediaType: "image/png", base64: "AAAA" } as const;
    expect(new Set(withKeys([image, { ...image }, { ...image, base64: "B" }]).map(({ key }) => key)).size).toBe(3);
  });

  it("names the day when a limit is reset not today", () => {
    const now = new Date(2026, 5, 1, 12).getTime();
    expect(resetTime(new Date(2026, 5, 1, 17).getTime(), now)).toMatch(/^5:00\sPM$/);
    expect(resetTime(new Date(2026, 5, 4, 17).getTime(), now)).toContain("June 4");
  });

  it("shows the changed lines between the common ones", () => {
    const kinds = (before: string, after: string) =>
      diffLines(before, after).map(({ kind, text }) => `${kind} ${text}`);
    expect(kinds("a\nb\nc", "a\nx\ny\nc")).toEqual(["same a", "removed b", "added x", "added y", "same c"]);
    expect(kinds("", "a")).toEqual(["added a"]);
    expect(kinds("a\na", "a")).toEqual(["same a", "removed a"]);
  });
});

it("shows every file of an action that changes several", () => {
  const edits = ["a.ts", "b.ts"].map((file_path) => ({ file_path, old_string: "one", new_string: file_path }));
  const diffs = toolDiffs("AcpEdit", { edits });
  expect(diffs.map(({ path, title }) => [path, title])).toEqual([
    ["a.ts", "a.ts"],
    ["b.ts", "b.ts"],
  ]);
  expect(diffs[1].lines).toEqual(diffLines("one", "b.ts"));
  expect(describeTool("AcpEdit", { edits }, "").detail).toBe("a.ts, b.ts");
  expect(otherInput("AcpEdit", { edits })).toBeNull();
  expect(otherInput("AcpEdit", { edits, files: ["c.ts"] })).toEqual({ files: ["c.ts"] });
});
