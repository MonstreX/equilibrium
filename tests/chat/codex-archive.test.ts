import { afterEach, expect, it, vi } from "vitest";
import { askArchivedToo, codexSessions } from "../../src/main/agents/codex/sessions";
import type { SavedStart } from "../../src/main/chat/saved";
import { setLanguage } from "../../src/shared/texts";

const calls = vi.hoisted(() => ({ asked: [] as string[], failing: "", answer: async () => ({ text: "the answer" }) }));
vi.mock("../../src/main/agents/codex/server", async (original) => ({
  ...(await original<object>()),
  listThreads: async () => ({
    active: ["C:\\none\\gone.jsonl", "C:\\none\\bad\0name.jsonl"].map((path, id) => ({
      ...{ id: String(id), preview: "", cwd: "C:\\p", createdAt: 1, updatedAt: 2, path },
    })),
    archived: [],
  }),
  askCodex: async (_start: unknown, work: (server: unknown) => unknown) =>
    work({
      request: async (method: string) => {
        calls.asked.push(method);
        if (method === calls.failing) throw new Error("database is locked");
        return { thread: { path: "C:\\x\\archived_sessions\\one.jsonl" } };
      },
    }),
}));
vi.mock("../../src/main/agents/codex/aside", () => ({ askThread: () => calls.answer() }));

setLanguage("en");
const tell = vi.fn();
const ask = () => askArchivedToo({ env: "win", sessionId: "s" } as SavedStart, "?", new AbortController().signal, tell);
afterEach(() => {
  calls.asked = [];
  vi.clearAllMocks();
});

it("puts a conversation back into the archive after the answer, also if there is none", async () => {
  const order = ["thread/read", "thread/unarchive", "thread/archive"];
  expect(await ask()).toEqual({ text: "the answer" });
  expect(calls.asked).toEqual(order);
  calls.asked = [];
  calls.answer = async () => Promise.reject(new Error("the limit is reached"));
  await expect(ask()).rejects.toThrow("the limit is reached");
  expect(calls.asked).toEqual(order);
});

it("keeps the file of a conversation that cannot be looked at, so that its reading tells of it", async () => {
  const files = (await codexSessions.list("win", "C:\\p")).map(({ file }) => file);
  expect(files).toEqual([undefined, { path: "C:\\none\\bad\0name.jsonl", size: 0, changed: 2000 }]);
});

it("asks Codex for no change that is already there", async () => {
  await codexSessions.archive("win", "s", true);
  expect(calls.asked).toEqual(["thread/read"]);
  await codexSessions.archive("win", "s", false);
  expect(calls.asked).toEqual(["thread/read", "thread/read", "thread/unarchive"]);
  calls.asked = [];
  // If it cannot be known, the change itself tells what is wrong.
  calls.failing = "thread/read";
  await codexSessions.archive("win", "s", true);
  expect(calls.asked).toEqual(["thread/read", "thread/archive"]);
  calls.failing = "";
});

it("does not lose the answer if the way back fails", async () => {
  calls.answer = async () => ({ text: "the answer" });
  calls.failing = "thread/archive";
  expect(await ask()).toEqual({ text: "the answer" });
  expect(tell).toHaveBeenCalledWith(expect.stringMatching(/not be put back into the archive.*database is locked/));
  // It is told also if there is no answer.
  tell.mockClear();
  calls.answer = async () => Promise.reject(new Error("the limit is reached"));
  await expect(ask()).rejects.toThrow("the limit is reached");
  expect(tell).toHaveBeenCalledTimes(1);
});
