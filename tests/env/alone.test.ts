import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { startAfter, startAlone } from "../../src/main/env/alone";

describe.runIf(process.platform === "linux")("a start after the end of another program", () => {
  const root = mkdtempSync(join(tmpdir(), "ade-alone-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("waits for that end, and the program may still get other rights", async () => {
    const out = join(root, 'it is "here" $HOME');
    const before = spawn("sleep", ["30"]);
    // `sudo` and `pkexec` work only without this mark, and Electron would set it.
    const script = 'grep NoNewPrivs /proc/self/status > "$1.part"; pwd >> "$1.part"; mv "$1.part" "$1"';
    await startAfter(before.pid ?? 0, "/bin/sh", ["-c", script, "sh", out], root);
    await new Promise((done) => setTimeout(done, 500));
    expect(existsSync(out)).toBe(false);
    before.kill();
    await vi.waitFor(() => expect(existsSync(out)).toBe(true), 5000);
    expect(readFileSync(out, "utf8")).toBe(`NoNewPrivs:\t0\n${root}\n`);
  });
});

/** A program without a console, as the app is one. It writes down how Windows was told to show its first window. */
const PROGRAM = `
using System; using System.IO; using System.Runtime.InteropServices;
static class Program {
  [StructLayout(LayoutKind.Sequential)] struct Info {
    public int cb; public IntPtr a, b, c; public int x, y, w, h, cx, cy, fill, flags; public short show, more;
    public IntPtr d, e, f, g; }
  [DllImport("kernel32.dll")] static extern void GetStartupInfoW(out Info info);
  static void Main(string[] args) {
    Info info; GetStartupInfoW(out info);
    File.WriteAllText(args[0] + ".part", info.show.ToString());
    File.Move(args[0] + ".part", args[0]);
  }
}`;

describe.runIf(process.platform === "win32")("a program that goes on alone", () => {
  const root = mkdtempSync(join(tmpdir(), "ade-alone-"));
  afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  it("shows its window, unless it is said to have none", async () => {
    const program = join(root, "program.exe");
    writeFileSync(join(root, "program.cs"), PROGRAM);
    const build = "Add-Type -Path program.cs -OutputAssembly program.exe -OutputType WindowsApplication";
    execFileSync("powershell.exe", ["-NoProfile", "-Command", build], { cwd: root, windowsHide: true });
    const told = async (isHidden?: boolean) => {
      const out = join(root, `hidden-${isHidden}`);
      await startAlone(program, [out], { isHidden });
      return vi.waitFor(() => readFileSync(out, "utf8"), 15_000);
    };
    // 0 is "hide", 10 is "as the program likes".
    expect([await told(), await told(true)]).toEqual(["10", "0"]);
  }, 40_000);
});
