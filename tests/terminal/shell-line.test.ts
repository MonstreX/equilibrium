import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readHistory, ShellLine } from "../../src/main/terminal/shell-line";

const ASK = "\u001b[24;8~";
const GIVE = "\u001b[23;8~";
/** Some tests stop the clock of the app. */
const setTimeoutNow = setTimeout;

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "ade-unit-"));
});
afterEach(() => {
  rmSync(folder, { recursive: true });
});

/** A shell that waits at its first prompt; `replies` answers a kind of request with a text, or with a started command. */
function start(shell: string, replies: (kind: string) => string | null = () => null) {
  const written: string[] = [];
  const asked = () => readFileSync(join(folder, "ask"), "utf8");
  const line = new ShellLine(shell, folder, (keys) => {
    written.push(keys);
    if (keys.endsWith("\r") || !keys.includes("\u001b")) return;
    const [kind, number] = asked().split("\n");
    const reply = replies(kind);
    if (reply !== null) writeFileSync(join(folder, `answer-${number}`), `${reply}\u0004`);
    queueMicrotask(() => line.follow([reply === null ? "C" : "K"], true));
  });
  line.follow(["D", "A", "B"], true);
  return { line, written, asked };
}

describe("a shell with the input field", () => {
  it("is ready at a prompt until a command starts", () => {
    const { line } = start("bash");
    expect(line.ready).toBe(true);
    line.follow(["C"], false);
    expect(line.ready).toBe(false);
    // A line editor draws its prompt again after the line has been entered.
    line.follow(["B"], false);
    expect(line.ready).toBe(false);
    line.follow(["D", "B"], false);
    expect(line.ready).toBe(true);
  });

  it("does not take a prompt that bash draws again for a new one", async () => {
    const { line } = start("bash");
    await line.submit("if true; then");
    line.follow(["E", "A", "B"], true);
    expect(line.ready).toBe(false);
    line.follow(["P"], true);
    expect(line.ready).toBe(true);
    await line.submit("fi");
    line.follow(["E", "P"], true);
    expect(line.ready).toBe(false);
    // The next line of the same request has a prompt of its own.
    line.follow(["P"], true);
    expect(line.ready).toBe(true);
  });

  it("is never ready if it does not know the keys", () => {
    const line = new ShellLine("bash", folder, () => undefined);
    line.follow(["D", "A", "B"], false);
    expect(line.ready).toBe(false);
  });

  it("does not take the prompt of another shell inside of it for its own", async () => {
    const { line, written } = start("bash");
    line.follow(["C"], true);
    line.follow(["D", "A", "B"], false);
    expect(line.ready).toBe(false);
    expect(await line.take()).toBeNull();
    expect(written).toEqual([]);
    line.follow(["C", "D", "A", "B"], true);
    expect(line.ready).toBe(true);
  });

  it("is left with the key of bash, in PowerShell with a request", async () => {
    const bash = start("bash");
    await bash.line.press("leave");
    expect(bash.written).toEqual(["\u0004"]);
    const { line, written, asked } = start("powershell");
    await line.press("leave");
    expect(written).toEqual([`${ASK}\r`]);
    expect(asked()).toMatch(/^leave\n/);
  });

  it("sends a sign that Git Bash may lose before every key", async () => {
    const { line, written } = start("gitbash");
    await line.submit("ls");
    expect(written).toEqual([`\0${ASK}\r`]);
  });

  it("is ready again when a command goes on in another line", () => {
    const { line } = start("bash");
    line.entered();
    line.follow(["P"], false);
    expect(line.ready).toBe(true);
  });

  it("gets a command through the file, so that no key in it means anything", async () => {
    const { line, written, asked } = start("bash");
    await line.submit("echo '\u001b\t'\nls");
    expect(asked()).toBe("run\n1\necho '\u001b\t'\nls\0");
    expect(written).toEqual([`${ASK}\r`]);
    await expect(line.submit("second")).rejects.toThrow("shell is busy");
  });

  it("can have a text put into its line without running it", async () => {
    const { line, written } = start("bash", () => "");
    await line.submit("not yet", false);
    expect(written).toEqual([ASK]);
    expect(line.ready).toBe(true);
  });

  it("gives back what was typed in its own line", async () => {
    expect(await start("powershell", () => "ab\ncd").line.take()).toBe("ab\ncd");
    expect(await start("bash", () => "ab\0 cd").line.take()).toBe("ab cd");
    expect(await start("bash", () => "\0").line.take()).toBe("");
  });

  it("answers nothing when it runs a line typed ahead instead", async () => {
    const { line } = start("bash", () => null);
    expect(await line.take()).toBeNull();
    expect(await line.history()).toBeNull();
  });

  it("answers one request after another", async () => {
    const { line } = start("powershell", (kind) => (kind === "history" ? "one\0two" : "0\x002\0Get-Item\0Get-Host"));
    const [history, completion] = await Promise.all([line.history(), line.complete("Ge", 2, false)]);
    expect(history).toEqual(["one", "two"]);
    expect(completion).toEqual({ from: 0, length: 2, names: ["Get-Item", "Get-Host"] });
  });

  it("completes in bash with its own Tab, twice to see the names", async () => {
    const { line, written, asked } = start("bash", () => "cd so/\0 rest");
    expect(await line.complete("cd s rest", 4, false)).toEqual({ from: 0, length: 4, names: ["cd so/"] });
    expect(asked()).toBe("complete\n1\ncd s\0 rest");
    await line.complete("cd s", 4, true);
    expect(written).toEqual([`${ASK}\t${GIVE}`, `${ASK}\t\t${GIVE}`]);
  });

  it.each(["", "  ", "ls; ", "ls |", "a &&\n"])("is not asked for all its programs: %j", async (text) => {
    const { line, written } = start("bash", () => "\0");
    expect(await line.complete(`${text}rest`, text.length, false)).toBeNull();
    expect(written).toEqual([]);
  });

  it("gives up its line with the key of the shell, in PowerShell with a request", async () => {
    const bash = start("bash");
    await bash.line.press("cancel");
    await bash.line.press("clear");
    expect(bash.written).toEqual(["\u0003", "\f"]);
    const { line, asked } = start("powershell", () => "");
    await line.press("cancel");
    expect(asked()).toBe("cancel\n1\n\0");
  });

  it("reports a shell that is silent and goes on with the next request", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const line = new ShellLine("bash", folder, () => undefined);
      line.follow(["D", "A", "B"], true);
      const taken = expect(line.take()).rejects.toThrow("did not answer");
      await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1));
      await vi.advanceTimersByTimeAsync(10_000);
      await taken;
      await line.submit("next");
      expect(readFileSync(join(folder, "ask"), "utf8")).toBe("run\n2\nnext\0");
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not take a late answer for that to the next request", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const keys = vi.fn();
      const line = new ShellLine("powershell", folder, keys);
      line.follow(["D", "A", "B"], true);
      const answer = (number: number, text: string) => {
        writeFileSync(join(folder, `answer-${number}`), text);
        line.follow(["K"], true);
      };
      const first = expect(line.complete("Get", 3, false)).rejects.toThrow("did not answer");
      await vi.waitFor(() => expect(keys).toHaveBeenCalledTimes(1));
      await vi.advanceTimersByTimeAsync(10_000);
      await first;
      const history = line.history();
      await vi.waitFor(() => expect(keys).toHaveBeenCalledTimes(2));
      answer(1, "0\x003\0Get-Item\u0004");
      await new Promise((done) => setTimeoutNow(done, 50));
      // The shell still writes: nothing is taken before the sign at the end.
      answer(2, "one\0t");
      await new Promise((done) => setTimeoutNow(done, 50));
      answer(2, "one\0two\u0004");
      expect(await history).toEqual(["one", "two"]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a line typed ahead", () => {
  const late = (number: number, text: string) => writeFileSync(join(folder, `answer-${number}`), `${text}\u0004`);

  it("is not lost when the answer comes while nobody waits for it", async () => {
    const keys = vi.fn();
    const line = new ShellLine("bash", folder, keys);
    line.follow(["D", "A", "B"], true);
    const first = line.take();
    await vi.waitFor(() => expect(keys).toHaveBeenCalledTimes(1));
    line.follow(["C"], true);
    expect(await first).toBeNull();
    // The command has ended, and the shell takes the key only now.
    line.follow(["D", "A", "B"], true);
    late(1, "echo rest\0");
    line.follow(["K"], true);
    const next = line.take();
    await vi.waitFor(() => expect(keys).toHaveBeenCalledTimes(2));
    late(2, "\0");
    line.follow(["K"], true);
    expect(await next).toBe("echo rest");
  });

  it("may come with the answer to the next request, before its key is pressed", async () => {
    const line = new ShellLine("bash", folder, () => undefined);
    line.follow(["D", "A", "B"], true);
    const taken = line.take();
    late(1, "");
    await vi.waitFor(() => expect(readFileSync(join(folder, "ask"), "utf8")).toMatch(/^take\n1/));
    late(1, "echo rest\0");
    line.follow(["K"], true);
    expect(await taken).toBe("echo rest");
  });

  it("is given once, also after several commands", async () => {
    const texts = [null, null, "c\0", "\0"];
    const { line } = start("bash", () => texts.shift() ?? null);
    for (const text of ["a", "b"]) {
      expect(await line.take()).toBeNull();
      line.follow(["D", "A", "B"], true);
      if (text === "b") late(2, "b\0");
    }
    expect(await line.take()).toBe("bc");
    expect(await line.take()).toBe("");
  });

  it("of an earlier shell in this folder is not taken for a new one", async () => {
    late(1, "old\0");
    const { line } = start("bash", () => null);
    expect(await line.take()).toBeNull();
    line.follow(["D", "A", "B"], true);
    const { line: next } = start("bash", () => "new\0");
    expect(await next.take()).toBe("new");
  });
});

describe("readHistory", () => {
  it("keeps the lines of a long command together", () => {
    const list = "1\t ls\n2\t for i in 1 2; do\necho $i\ndone\n3\t*edited\n";
    expect(readHistory(list)).toEqual(["ls", "for i in 1 2; do\necho $i\ndone", "edited"]);
  });

  it("does not take a line of a command for the next number", () => {
    expect(readHistory("7\t cat <<E\n3\t x\nE\n8\t pwd\n")).toEqual(["cat <<E\n3\t x\nE", "pwd"]);
    expect(readHistory("")).toEqual([]);
  });
});
