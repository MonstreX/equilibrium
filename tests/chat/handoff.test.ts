import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { newestOf } from "../../src/main/agents/codex/server";
import { handoffText, writeHandoff } from "../../src/main/chat/handoff";
import { setLanguage } from "../../src/shared/texts";
import type { ChatItem, Project } from "../../src/shared/types";

let project: Project;
beforeEach(() => {
  setLanguage("en");
  project = { env: "win", path: mkdtempSync(join(tmpdir(), "ade-handoff-")) } as Project;
});
afterEach(() => rmSync(project.path, { recursive: true }));

const user = (text: string, more = {}): ChatItem => ({ id: `u:${text}`, type: "user", text, ...more });
const agent = (text: string): ChatItem => ({ id: `a:${text}`, type: "text", text });
const tool = (name: string, input: object, more = {}): ChatItem =>
  ({ id: `${name}:${JSON.stringify(input)}`, type: "tool", name, input, status: "done", ...more }) as ChatItem;
const from = { title: "The shop", agent: "Claude" };

it("writes down who has said what, with the actions in short", () => {
  const items = [
    user("fix the cart"),
    { id: "t", type: "thinking", text: "hm" } as ChatItem,
    agent("I look at it."),
    tool("Read", { file_path: "src/cart.ts" }),
    tool("Bash", { command: "npm\n  test" }, { status: "error" }),
    tool("Grep", { pattern: "inside of a subagent" }, { parentId: "x" }),
    tool("CodexEdit", { changes: [{ path: "a.ts" }, { path: "b.ts" }] }),
    tool("AcpEdit", { edits: [{ file_path: "c.ts" }, { file_path: "d.ts" }], command: "sed x" }),
    tool("Edit", { file_path: "new.ts", files: ["old.ts"] }),
    agent("Fixed."),
    user("thanks", { queued: true }),
  ];
  const text = handoffText({ items }, from);
  expect(text).toMatch(/^# Handoff: The shop\n\nThis is the record of a conversation of the user with Claude /);
  expect(text.slice(text.indexOf("## Conversation"))).toBe(`## Conversation

### User

fix the cart

### Agent

I look at it.

- Read: src/cart.ts
- Bash: npm test (failed)
- Edit: a.ts, b.ts
- Edit: c.ts, d.ts
- Edit: new.ts, old.ts

Fixed.
`);
});

it("begins with the summary and the tasks that are left", () => {
  const todos = [
    { content: "one", status: "completed" },
    { content: "two", status: "pending" },
  ];
  const text = handoffText({ items: [user("go on"), tool("TodoWrite", { todos })], summary: "Much was done." }, from);
  expect(text).toContain("## Summary of the last compaction\n\nMuch was done.\n\n## Tasks\n\n- [x] one\n- [ ] two\n\n");
  expect(text).toContain("## Conversation after the summary\n\n### User\n\ngo on");
  expect(text).not.toContain("left out");
});

it("keeps the first message and the newest ones of a long conversation", () => {
  const long = Array.from({ length: 40 }, (_, index) => agent(`${index} ${"x".repeat(5000)}`));
  const text = handoffText({ items: [user("the task"), ...long, user("the last")] }, from);
  expect(text.length).toBeLessThan(70_000);
  expect(text).toMatch(/### User\n\nthe task\n\n_Older messages are left out here\._\n\n### Agent\n\n29 x/);
  expect(text.trimEnd().endsWith("the last")).toBe(true);
  // What is dropped is always said, also after a summary and if no message of the user is among it.
  const dropped = "_Older messages are left out here._";
  expect(handoffText({ items: [user("go on"), ...long], summary: "Before." }, from)).toContain(dropped);
  expect(handoffText({ items: [...long, user("the last")] }, from)).toContain(dropped);
  expect(handoffText({ items: [user("go on")], summary: "Before.", hasGap: true }, from)).toContain(dropped);
  expect(handoffText({ items: [user("go on"), agent("done")] }, from)).not.toContain(dropped);
  // One message alone does not fill the file either.
  expect(handoffText({ items: [user("y".repeat(100_000))] }, from).length).toBeLessThan(10_000);
});

it("hands over a summary alone", () => {
  expect(handoffText({ items: [], summary: "All of it." }, from).trimEnd().endsWith("compaction\n\nAll of it.")).toBe(
    true,
  );
});

it("never writes over a file that is there", async () => {
  writeFileSync(join(project.path, "HANDOFF.md"), "of the user");
  expect(await writeHandoff(project, "first")).toBe("HANDOFF-2.md");
  expect(await writeHandoff(project, "second")).toBe("HANDOFF-3.md");
  expect(readdirSync(project.path)).toHaveLength(3);
  expect(readFileSync(join(project.path, "HANDOFF.md"), "utf8")).toBe("of the user");
  // The user has given up while it was written.
  await expect(writeHandoff(project, "third", AbortSignal.abort())).rejects.toThrow();
  expect(readdirSync(project.path)).toHaveLength(3);
});

it("takes a conversation of Codex from the profile that has gone on with it last", () => {
  const read = (updatedAt: number, ...turns: number[]) => ({ updatedAt, turns });
  expect(newestOf([read(5, 1), read(7, 1, 2), read(6, 1, 2, 3)]).turns).toEqual([1, 2]);
  // The time is in whole seconds.
  expect(newestOf([read(5, 1), read(5, 1, 2), read(5, 1)]).turns).toEqual([1, 2]);
});
