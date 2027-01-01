import { describe, expect, it } from "vitest";
import { answered, readAsk, refusal } from "../../src/main/agents/codex/asks";
import { codexContext, codexLimits } from "../../src/main/agents/codex/limits";
import { CodexReader } from "../../src/main/agents/codex/reader";
import { describeTool, otherInput, shownCommand, toolDiffs, toolFile } from "../../src/renderer/chat/tools";

const user = (id: string, text: string) => ({ id, type: "userMessage", content: [{ type: "text", text }] });

describe("CodexReader", () => {
  it("reads a saved conversation", () => {
    const items = new CodexReader().history([
      {
        id: "t1",
        status: "completed",
        items: [
          { ...user("u1", "hello"), clientId: "mine" },
          { id: "r1", type: "reasoning", summary: ["one", "two"] },
          { id: "c1", type: "commandExecution", command: "ls", cwd: "/p", status: "failed", aggregatedOutput: "no" },
          { id: "a1", type: "agentMessage", text: "done" },
          { id: "x1", type: "somethingNew" },
        ],
      },
      { id: "t2", status: "failed", items: [user("u2", "more")], error: { message: "The network is gone" } },
      { id: "t3", status: "failed", items: [], error: { message: "", codexErrorInfo: "usageLimitExceeded" } },
      { id: "t4", status: "failed", items: [], error: { message: "401", codexErrorInfo: "unauthorized" } },
    ]);
    expect(items).toEqual([
      { id: "mine", type: "user", text: "hello" },
      { id: "r1", type: "thinking", text: "one\n\ntwo" },
      {
        ...{ id: "c1", type: "tool", name: "CodexCommand", status: "error" },
        ...{ input: { command: "ls", cwd: "/p" }, result: "no" },
      },
      { id: "a1", type: "text", text: "done" },
      { id: "u2", type: "user", text: "more" },
      { id: "t2:end", type: "notice", level: "error", text: "The network is gone" },
      { id: "t3:end", type: "limit", resetsAt: null },
      { id: "t4:end", type: "notice", level: "error", text: "401", needs: "login" },
    ]);
  });

  it("tells the time of what was saved, as exactly as Codex has written it down", () => {
    const turn = { id: "t", status: "interrupted", startedAt: 1000, completedAt: 1060 };
    const items = [{ ...user("u", "hello"), startedAtMs: 1_000_250 }, { ...user("v", "more") }];
    const old = { id: "o", status: "completed", startedAt: null, items: [user("w", "long ago")] };
    const read = new CodexReader().history([old, { ...turn, items }]);
    expect(read.map(({ id, at }) => [id, at])).toEqual([
      ["w", undefined],
      ["u", 1_000_250],
      ["v", 1_000_000],
      ["t:end", 1_060_000],
    ]);
  });

  it("lets answers and the output of commands grow, and closes what was stopped", () => {
    const reader = new CodexReader();
    expect(reader.item({ id: "a", type: "agentMessage", text: "" }, true)).toBeUndefined();
    reader.grow("item/agentMessage/delta", { itemId: "a", delta: "Hel" });
    expect(reader.grow("item/agentMessage/delta", { itemId: "a", delta: "lo" })).toEqual({
      ...{ id: "a", type: "text", text: "Hello", streaming: true },
    });
    reader.item({ id: "c", type: "commandExecution", command: "x", status: "inProgress" }, true);
    expect(reader.grow("item/commandExecution/outputDelta", { itemId: "c", delta: "1\n" })).toMatchObject({
      status: "running",
      result: "1\n",
    });
    expect(reader.finish({ id: "t", status: "interrupted" })).toEqual([
      { id: "a", type: "text", text: "Hello", streaming: false },
      expect.objectContaining({ id: "c", status: "error", result: "1\n" }),
      { id: "t:end", type: "notice", level: "info", text: "Stopped." },
    ]);
    expect(reader.finish({ id: "t2", status: "completed" })).toEqual([]);
    // Stopped before the first letter: there is nothing to show.
    reader.item({ id: "r", type: "reasoning", summary: [] }, true);
    reader.item({ id: "b", type: "agentMessage", text: "" }, true);
    expect(reader.finish({ id: "t3", status: "interrupted" })).toEqual([
      { id: "t3:end", type: "notice", level: "info", text: "Stopped." },
    ]);
  });
});

describe("questions of Codex", () => {
  const read = (method: string, params: Record<string, unknown>) =>
    readAsk(method, { turnId: "t", ...params }, 7, () => ({ changes: [] }));

  it("give the user's choice back in the words of the protocol", () => {
    const rule = ["git", "push"];
    const ask = read("item/commandExecution/requestApproval", {
      ...{ command: "git push", cwd: "/p", reason: "Network", proposedExecpolicyAmendment: rule },
    });
    if (typeof ask !== "object") throw new Error("No question");
    expect(ask.item).toEqual({
      ...{ id: "ask:t:7", type: "permission", tool: "CodexCommand", input: { command: "git push", cwd: "/p" } },
      ...{ reason: "Network", always: "commands that begin with “git push”, in all projects" },
    });
    expect(ask.reply({ kind: "allow" })).toEqual({ decision: "accept" });
    expect(ask.reply({ kind: "deny" })).toEqual({ decision: "decline" });
    expect(ask.reply({ kind: "always" })).toEqual({
      decision: { acceptWithExecpolicyAmendment: { execpolicy_amendment: rule } },
    });
    expect(answered(ask.item, { kind: "always" })).toMatchObject({ answer: "always" });
  });

  it("do not offer a lasting permission that Codex has not offered", () => {
    const ask = read("item/commandExecution/requestApproval", { command: "ls", availableDecisions: ["accept"] });
    expect(ask).toMatchObject({ item: { input: { command: "ls" } } });
    expect((ask as { item: object }).item).not.toHaveProperty("always");
  });

  it("offer a rule for all projects only if Codex does", () => {
    const rule = ["git", "push"];
    const params = { command: "git push", proposedExecpolicyAmendment: rule };
    const decisions = ["accept", { acceptWithExecpolicyAmendment: { execpolicy_amendment: rule } }, "cancel"];
    const always = (availableDecisions: unknown[]) => {
      const ask = read("item/commandExecution/requestApproval", { ...params, availableDecisions });
      if (typeof ask !== "object" || ask.item.type !== "permission") throw new Error("No permission");
      return [ask.item.always, ask.reply({ kind: "always" })];
    };
    expect(always(decisions)).toEqual([
      "commands that begin with “git push”, in all projects",
      { decision: { acceptWithExecpolicyAmendment: { execpolicy_amendment: rule } } },
    ]);
    expect(always(["accept", "cancel"])[0]).toBeUndefined();
    expect(always(["accept", "acceptForSession"])).toEqual([
      "this command until the end of the conversation",
      { decision: "acceptForSession" },
    ]);
  });

  it("name the address when a command wants into the network", () => {
    const ask = read("item/commandExecution/requestApproval", {
      ...{ command: "npm i", cwd: "/p", networkApprovalContext: { host: "example.com", protocol: "https" } },
      ...{ proposedExecpolicyAmendment: ["npm"], availableDecisions: ["accept", "acceptForSession", "cancel"] },
    });
    if (typeof ask !== "object" || ask.item.type !== "permission") throw new Error("No permission");
    const { tool, input, always } = ask.item;
    expect(describeTool(tool, input, "/p")).toEqual({ title: "Network access", detail: "example.com" });
    expect(input).toMatchObject({ command: "npm i", protocol: "https" });
    expect(always).toBe("access to example.com for any command until the end of the conversation");
    expect(ask.reply({ kind: "always" })).toEqual({ decision: "acceptForSession" });
  });

  it("show everything a command or an edit asks for", () => {
    const permissions = { network: { enabled: true }, fileSystem: null };
    expect(
      read("item/commandExecution/requestApproval", { command: "ls", additionalPermissions: permissions }),
    ).toMatchObject({ item: { tool: "CodexCommand", input: { command: "ls", permissions } } });
    expect(read("item/commandExecution/requestApproval", { command: "y", kind: "writeStdin" })).toMatchObject({
      item: { tool: "Input to a running command", input: { command: "y" } },
    });
    expect(read("item/fileChange/requestApproval", { itemId: "i", grantRoot: "/data" })).toMatchObject({
      item: {
        input: { folder: "/data" },
        always: "edits of any files in the folder /data until the end of the conversation",
      },
    });
  });

  it("do not leave a password in the chat", () => {
    const questions = [{ id: "q1", header: "Key", question: "The key?", isSecret: true, options: null }];
    const ask = read("item/tool/requestUserInput", { questions });
    if (typeof ask !== "object") throw new Error("No question");
    expect(ask.item).toMatchObject({ questions: [{ secret: true }] });
    const answer = { kind: "answers", answers: { "The key?": "s3cret" } } as const;
    expect(ask.reply(answer)).toEqual({ answers: { q1: { answers: ["s3cret"] } } });
    expect(answered(ask.item, answer)).toMatchObject({ answers: { "The key?": "Answer hidden" } });
  });

  it("refuse additional rights as a whole", () => {
    const ask = read("item/permissions/requestApproval", { permissions: { network: true }, cwd: "/p" });
    if (typeof ask !== "object") throw new Error("No question");
    expect(ask.reply({ kind: "deny" })).toEqual({ permissions: {}, scope: "turn" });
    expect(ask.reply({ kind: "allow" })).toEqual({ permissions: { network: true }, scope: "turn" });
  });

  it("pass answers by the numbers of the questions", () => {
    const questions = [{ id: "q1", header: "Colour", question: "Which?", options: null }];
    const ask = read("item/tool/requestUserInput", { questions });
    if (typeof ask !== "object") throw new Error("No question");
    expect(ask.reply({ kind: "answers", answers: { "Which?": "red" } })).toEqual({
      answers: { q1: { answers: ["red"] } },
    });
  });

  it("are refused if the chat cannot show them", () => {
    const form = read("mcpServer/elicitation/request", { serverName: "s", message: "Fill in", _meta: null });
    expect(form).toContain("asks to fill in a form");
    const page = { serverName: "s", mode: "url", message: "Log in", url: "https://example.com/a", _meta: null };
    expect(read("mcpServer/elicitation/request", page)).toMatch(/to open the page https:\/\/example\.com\/a.*Log in/);
    const person = { serverName: "s", mode: "openai/userVerification", title: "Payment", description: "10 euro" };
    const refused = read("mcpServer/elicitation/request", person);
    expect(refused).toMatch(/to confirm that it is you.*Payment\. 10 euro/);
    expect(refused).not.toContain("undefined");
    expect(refusal.action).toBe("decline");
    expect(read("something/new", {})).toBeUndefined();
  });
});

it("codexContext leaves out what every conversation begins with", () => {
  expect(codexContext(4000, 38_000)).toBe(0);
  expect(codexContext(25_000, 38_000)).toBe(50);
  expect(codexContext(50_000, 38_000)).toBe(100);
  expect(codexContext(1, 8000)).toBe(100);
});

describe("codexLimits", () => {
  it("tells the windows apart by their length", () => {
    const window = (usedPercent: number, windowDurationMins: number) => ({
      usedPercent,
      windowDurationMins,
      resetsAt: 5,
    });
    expect(codexLimits({ limitId: "codex", primary: window(3, 10_080), secondary: window(4, 300) })).toEqual({
      fiveHour: { usedPercent: 4, resetsAt: 5000, minutes: 300 },
      weekly: { usedPercent: 3, resetsAt: 5000, minutes: 10_080 },
    });
    // Of two long ones the fuller is reached first.
    for (const [primary, secondary] of [
      [window(70, 10_080), window(20, 43_200)],
      [window(20, 43_200), window(70, 10_080)],
    ])
      expect(codexLimits({ primary, secondary })).toEqual({
        weekly: { usedPercent: 70, resetsAt: 5000, minutes: 10_080 },
      });
    expect(codexLimits({ limitId: "codex_other", primary: window(3, 300) })).toBeNull();
    expect(codexLimits({ primary: null, secondary: null })).toBeNull();
    expect(codexLimits(undefined)).toBeNull();
  });
});

describe("cards of the actions of Codex", () => {
  it("show the command without the shell around it", () => {
    const shells = [
      `"C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -Command 'git status'`,
      "/bin/bash -lc 'git status'",
      'bash -c "git status"',
      `"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command 'git status'`,
      `"C:\\Users\\Josh Smith\\WindowsApps\\pwsh.exe" -NoProfile -Command "git status"`,
    ];
    for (const command of shells) expect(shownCommand(command)).toBe("git status");
    expect(shownCommand("git status")).toBe("git status");
    // Before a permission the user sees the whole of it, and where it runs.
    expect(otherInput("CodexCommand", { command: "ls", cwd: "/p" })).toEqual({ cwd: "/p" });
  });

  it("show changes as a diff and open the only file", () => {
    const changes = [
      { path: "/p/a.ts", kind: { type: "update", move_path: null }, diff: "@@ -1 +1 @@\n-a\n+b\n" },
      { path: "/p/new.ts", kind: { type: "add" }, diff: "x\ny\n" },
    ];
    expect(describeTool("CodexEdit", { changes }, "/p")).toEqual({ title: "Edit", detail: "a.ts, new.ts" });
    const update = [
      { kind: "same", text: "@@ -1 +1 @@" },
      { kind: "removed", text: "a" },
      { kind: "added", text: "b" },
    ];
    const added = [
      { kind: "added", text: "x" },
      { kind: "added", text: "y" },
    ];
    expect(toolDiffs("CodexEdit", { changes })).toEqual([
      { path: "/p/a.ts", title: "/p/a.ts", lines: update },
      { path: "/p/new.ts", title: "/p/new.ts", lines: added },
    ]);
    expect(toolDiffs("CodexEdit", { changes: [changes[0]] })).toEqual([{ path: "/p/a.ts", lines: update }]);
    expect(toolFile({ changes })).toBeUndefined();
    expect(toolFile({ changes: [changes[0]] })).toBe("/p/a.ts");
    expect(otherInput("CodexEdit", { changes, folder: "/other" })).toEqual({ folder: "/other" });
  });
});
