import { execFile } from "node:child_process";
import { copyFile, link, symlink } from "node:fs/promises";
import { join } from "node:path";
import { t } from "@shared/texts";
import { run } from "./exec";
import type { Host } from "./host-contract";
import { heldBy } from "./windows-holder";
import { Jobs } from "./windows-jobs";
import { findEditor, findProgram, startOf } from "./windows-programs";
import { launch, shells } from "./windows-shells";

async function commandLine(pid: number): Promise<string | null> {
  const show = [
    "$ErrorActionPreference = 'Stop'",
    "[Console]::OutputEncoding = [Text.Encoding]::UTF8",
    `$found = Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}'`,
    "if ($found) { 'line=' + $found.CommandLine } else { 'none' }",
  ].join("; ");
  const { code, stdout, stderr } = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", show]);
  const told = stdout.trim();
  if (code === 0 && told === "none") return null;
  if (code === 0 && told.length > "line=".length) return told.slice("line=".length);
  throw new Error(t().background.processUnknown(pid, stderr.trim()));
}

export const windows: Host = {
  env: "win",
  home: () => process.env.USERPROFILE ?? "C:\\",
  tabProcesses: (scripts) => new Jobs(join(scripts, "jobs.ps1")),
  commandLine,
  heldBy,
  endTree: (child) => {
    if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
    const args = ["/T", "/F", "/PID", String(child.pid)];
    execFile("taskkill.exe", args, { windowsHide: true }, (error) => {
      if (error) child.kill();
    });
  },
  channel: (name) => `\\\\.\\pipe\\${name}`,
  findProgram,
  startOf,
  editor: findEditor,
  linkFile: async (target, path) => {
    try {
      // Symbolic links need special rights, and hard links do not lead to another disk.
      await link(target, path).catch(() => symlink(target, path, "file"));
      return "link";
    } catch {
      await copyFile(target, path);
      return "copy";
    }
  },
  // A junction, unlike a symbolic link, needs no special rights.
  linkFolder: (target, path) => symlink(target, path, "junction"),
  shells,
  launch,
};
