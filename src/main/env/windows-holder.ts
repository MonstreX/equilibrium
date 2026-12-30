import { cleanEnv, run, whyFailed } from "./exec";
import type { Holder, RunningProgram } from "./host-contract";

/**
 * The Restart Manager tells which programs have a file open, also one that is locked. Then the way up to the program with
 * a window: Windows gives the number of a program that has ended to another one, so a parent has to be the older one.
 */
const LOOK = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class AdeHolder {
  [StructLayout(LayoutKind.Sequential)] struct Unique { public int Id; public uint Low; public uint High; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Info {
    public Unique Process;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string Name;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string Service;
    public int Type; public uint Status; public uint Session; public int Restartable;
  }
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmStartSession(out uint session, int flags, string key);
  [DllImport("rstrtmgr.dll")] static extern int RmEndSession(uint session);
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
  static extern int RmRegisterResources(uint session, uint count, string[] files, uint programs, IntPtr a, uint services, IntPtr b);
  [DllImport("rstrtmgr.dll")]
  static extern int RmGetList(uint session, out uint needed, ref uint count, [In, Out] Info[] list, ref uint reasons);
  public static int Of(string file) {
    uint session, needed, reasons = 0, count = 8;
    if (RmStartSession(out session, 0, Guid.NewGuid().ToString("N")) != 0) return 0;
    try {
      Info[] list = new Info[8];
      if (RmRegisterResources(session, 1, new string[] { file }, 0, IntPtr.Zero, 0, IntPtr.Zero) != 0) return 0;
      return RmGetList(session, out needed, ref count, list, ref reasons) == 0 && count > 0 ? list[0].Process.Id : 0;
    } finally { RmEndSession(session); }
  }
}
'@
$number = [AdeHolder]::Of($env:ADE_FILE)
$child = $null
for ($step = 0; $number -and $step -lt 12; $step++) {
  $one = Get-CimInstance Win32_Process -Filter "ProcessId=$number"
  if (-not $one -or ($child -and $one.CreationDate -gt $child.CreationDate)) { break }
  $title = ''
  # Not every file can be read; its name is enough then.
  try { $title = [Diagnostics.FileVersionInfo]::GetVersionInfo($one.ExecutablePath).FileDescription } catch { }
  @{ pid = [int]$one.ProcessId; file = "$($one.Name)"; title = "$title"; line = "$($one.CommandLine)" } | ConvertTo-Json -Compress
  $child = $one
  $number = $one.ParentProcessId
}`;

/** Fails if nobody can tell. */
export async function heldBy(file: string, timeout: number): Promise<Holder | undefined> {
  const env = cleanEnv({ ADE_FILE: file });
  const args = ["-NoProfile", "-NonInteractive", "-Command", LOOK];
  const answer = await run("powershell.exe", args, { env, timeout });
  if (answer.code !== 0) throw new Error(whyFailed(answer));
  const lines = answer.stdout.split(/\r?\n/).filter((line) => line.startsWith("{"));
  const programs = lines.map((line): RunningProgram => JSON.parse(line));
  return programs.length > 0 ? { programs, isOwn: programs.some(({ pid }) => pid === process.pid) } : undefined;
}
