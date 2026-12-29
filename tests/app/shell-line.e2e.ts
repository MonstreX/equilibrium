import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type IPty, spawn } from "node-pty";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { host } from "../../src/main/env/host";
import { MarkScanner } from "../../src/main/terminal/output";
import { ShellLine } from "../../src/main/terminal/shell-line";
import { launchShell } from "../../src/main/terminal/shells";
import { by, LINUX, ownPrompt, until } from "./harness";

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** A prompt with the marks that Windows Terminal recommends. */
const INNER = 'function prompt { $e = [char]27; $b = [char]7; "$e]133;D$b$e]133;A$($b)inner> $e]133;B$b" }';

/** The real shells without a window: requests follow each other faster than a user can type. */
describe.each(by(["powershell", "gitbash", LINUX], [LINUX]))("the line of %s", (shell) => {
  const isPowershell = shell === "powershell";
  const root = mkdtempSync(join(tmpdir(), "ade-test-"));
  let pty: IPty;
  let line: ShellLine;
  let output = "";
  let ended: Promise<unknown>;
  let over = false;

  beforeAll(async () => {
    const [run, home] = [join(root, "run"), join(root, "home")];
    mkdirSync(run);
    // Without this folder PowerShell puts its cache into the current one.
    mkdirSync(join(home, "AppData", "Local"), { recursive: true });
    const { file, args, cwd } = await launchShell(shell, { env: host.env, path: root }, resolve("resources/shell"));
    const own = { USERPROFILE: home, HOME: home, APPDATA: root, HISTFILE: "/dev/null" };
    const env = { ...process.env, ...own, ADE_RUN_DIR: run, WSLENV: "ADE_RUN_DIR/p:HISTFILE" };
    pty = spawn(file, args, { cwd, env, cols: 100, rows: 30 });
    line = new ShellLine(shell, run, (keys) => pty.write(keys));
    ended = new Promise((done) => pty.onExit(done)).then(() => {
      over = true;
    });
    const scanner = new MarkScanner();
    pty.onData((data) => {
      output += data;
      line.follow(scanner.scan(data), scanner.takesLines);
    });
    await until("the first prompt", async () => line.ready, 20_000);
  });
  afterAll(async () => {
    if (!over) pty.kill();
    await ended;
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  });

  it("gives back at once what has just been put into it", async () => {
    const [, first, second] = await Promise.all([line.submit("text", false), line.take(), line.take()]);
    expect([first, second]).toEqual(["text", ""]);
  });

  it("takes a command right after another line has been given up", async () => {
    await line.submit("given up", false);
    const [, empty] = await Promise.all([line.press("cancel"), line.take()]);
    expect(empty).toBe("");
    await Promise.all([line.press("cancel"), line.submit(isPowershell ? "'af' + 'ter'" : "echo af''ter")]);
    await until("the command has run", async () => output.includes("after"));
    await until("the prompt", async () => line.ready);
  });

  it("gives up a command that goes on in another line", async () => {
    await line.submit(isPowershell ? "if (1) {" : "if true; then");
    await until("the second prompt", async () => line.ready);
    const [, empty] = await Promise.all([line.press("cancel"), line.take()]);
    expect(empty).toBe("");
  });

  it("clears the screen and answers the next request", async () => {
    const [, empty] = await Promise.all([line.press("clear"), line.take()]);
    expect(empty).toBe("");
  });

  it("loses nothing of several lines typed ahead", async () => {
    await line.submit("sleep 1");
    await pause(300);
    pty.write(`${isPowershell ? "'fir' + 'st'" : "echo fir''st"}\recho rest`);
    // As the window does it: every prompt is asked for its line.
    let text = "";
    await until("the rest of the text", async () => {
      if (line.ready) text += (await line.take()) ?? "";
      return text !== "";
    });
    expect(text).toBe("echo rest");
    expect(output).toContain("first");
  });

  it("leaves another shell inside of it alone", async () => {
    // With the marks that other terminals recommend, and without those of the app.
    const inner = isPowershell
      ? `powershell -NoLogo -NoProfile -NoExit -EncodedCommand ${Buffer.from(INNER, "utf16le").toString("base64")}`
      : "PS1='\\[\\e]133;D\\a\\e]133;A\\a\\]inner> \\[\\e]133;B\\a\\]' bash --norc -i";
    const from = output.length;
    await line.submit(inner);
    // Once in the command itself, if the shell shows it, and then as the prompt.
    const prompt = `${String.fromCharCode(27)}]133;A${String.fromCharCode(7)}`;
    await until("the prompt of the other shell", async () => output.slice(from).includes(prompt), 20_000);
    await pause(300);
    expect(line.ready).toBe(false);
    expect(await line.take()).toBeNull();
    pty.write("exit\r");
    await until("the first shell again", async () => line.ready);
    expect(await line.take()).toBe("");
  });

  it("loses nothing while its terminal changes its size", async () => {
    for (let round = 0; round < 12; round++) {
      const word = `size${round}`;
      pty.resize(100, round % 2 ? 30 : 26);
      await line.submit("kept", false);
      pty.resize(100, round % 2 ? 26 : 30);
      expect(await line.take()).toBe("kept");
      pty.resize(100, round % 2 ? 30 : 26);
      await line.submit(isPowershell ? `'${word}' + 'x'` : `echo ${word}''x`);
      await until("the command has run", async () => output.includes(`${word}x`) && line.ready);
    }
  });

  it.skipIf(isPowershell)("does not depend on how bash reads its prompt", async () => {
    await line.submit("shopt -u promptvars");
    await until("the prompt", async () => line.ready);
    expect(await line.take()).toBe("");
    await line.submit("shopt -s promptvars");
    await until("the prompt again", async () => line.ready);
  });

  it("works with a prompt that has marks of the user's own", async () => {
    await line.submit(ownPrompt(isPowershell));
    await until("the prompt of the user", async () => line.ready && output.includes("mine> "));
    await line.submit(isPowershell ? "'mi' + 'ned'" : "echo mi''ned");
    await until("the command has run", async () => output.includes("mined") && line.ready);
    expect(await line.take()).toBe("");
  });

  it.skipIf(isPowershell)("does not take a shell that inherits this prompt for its own", async () => {
    await line.submit("export PS1; bash --norc -i");
    await pause(1500);
    expect(line.ready).toBe(false);
    expect(await line.take()).toBeNull();
    pty.write("echo nes''ted\r");
    await until("the other shell works", async () => output.includes("nested"));
    pty.write("exit\r");
    await until("the first shell again", async () => line.ready);
    expect(await line.take()).toBe("");
  });

  it("still answers after all this", async () => {
    expect((await line.history())?.length).toBeGreaterThan(1);
    const last = isPowershell ? "'la' + 'st'" : "echo la''st";
    await line.submit(last);
    await until("the last command has run", async () => output.includes("last") && line.ready);
    expect((await line.history())?.at(-1)).toBe(last);
    expect(await line.take()).toBe("");
  });

  it("ends when the user leaves it", async () => {
    await line.press("leave");
    await until("the end", async () => over);
  });
});
