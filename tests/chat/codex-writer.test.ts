import { beforeEach, expect, it, vi } from "vitest";
import { withHolder } from "../../src/main/agents/codex/writer";
import type { Holder } from "../../src/main/env/host";
import { setLanguage } from "../../src/shared/texts";

const holderOf = vi.hoisted(() => vi.fn());
vi.mock("../../src/main/env/holder", async (original) => ({ ...(await original<object>()), holderOf }));

const REFUSED = new Error("thread 01a2 already has an active writer");
const say = async (error = REFUSED, thread: unknown = "01a2") =>
  (await withHolder(error, "win", "C:\\home\\.codex", thread)).message;
const holder = (isOwn: boolean, line: string, ...above: string[]): Holder => ({
  isOwn,
  programs: [line, ...above].map((one, index) => ({ pid: index + 1, file: one.split(" ")[0], title: "", line: one })),
});

beforeEach(() => {
  vi.clearAllMocks();
  setLanguage("en");
});

it("says who holds the conversation and what to do", async () => {
  // The service has inherited the mark of the tab it was started from, but it does not end with the tab.
  holderOf.mockResolvedValueOnce(holder(true, "codex.exe app-server --listen unix:// --managed-daemon"));
  expect(await say()).toMatch(/^Codex still keeps .* another terminal\. Close it there, wait about a minute/);
  expect(holderOf).toHaveBeenCalledWith("win", "C:\\home\\.codex\\thread-writer-locks\\01a2.lock");
  holderOf.mockResolvedValueOnce(holder(true, "codex.exe app-server", "electron.exe"));
  expect(await say()).toContain("This app itself still has the conversation open");
  holderOf.mockResolvedValueOnce(holder(false, "codex.exe app-server", "node.exe", "Code.exe"));
  expect(await say()).toContain("open in another program: Code. Close it there");
});

it("says it without a name if nobody can tell", async () => {
  holderOf.mockResolvedValueOnce(undefined);
  expect(await say()).toBe("This conversation is open in another program or terminal. Close it there and try again.");
  holderOf.mockResolvedValueOnce(holder(false, "codex.exe", "bash.exe"));
  expect(await say()).toContain("another program or terminal");
});

it("speaks the language of the interface", async () => {
  setLanguage("ru");
  holderOf.mockResolvedValueOnce(holder(false, "codex.exe", "Code.exe"));
  expect(await say()).toBe("Этот разговор открыт в другой программе: Code. Закройте его там и повторите.");
});

it("leaves any other error as it is, and looks for nobody", async () => {
  expect(await say(new Error("no rollout found"))).toBe("no rollout found");
  // The question was about no conversation.
  expect(await say(REFUSED, null)).toBe(REFUSED.message);
  expect(holderOf).not.toHaveBeenCalled();
});
