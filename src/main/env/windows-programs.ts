import { dirname, isAbsolute, join } from "node:path";
import { quoteForCmd } from "@shared/quote";
import { run } from "./exec";
import type { ProgramStart } from "./host-contract";
import { exists, findOnPath } from "./on-path";

/** A program inside of a package lies beside the script that npm has put on PATH. */
export function findProgram(name: string, packaged: string[] = []): string | undefined {
  const [found] = findOnPath(`${name}.exe`);
  return (
    found ??
    findOnPath(`${name}.cmd`)
      .flatMap((script) => packaged.map((program) => join(dirname(script), "node_modules", program)))
      .find(exists)
  );
}

function programFolders(): string[] {
  const { ProgramFiles, LOCALAPPDATA } = process.env;
  return [ProgramFiles, LOCALAPPDATA && join(LOCALAPPDATA, "Programs")].filter((folder) => folder !== undefined);
}

async function registeredGit(): Promise<string | null> {
  for (const hive of ["HKLM", "HKCU"]) {
    const { stdout } = await run("reg.exe", ["query", `${hive}\\SOFTWARE\\GitForWindows`, "/v", "InstallPath"]);
    const found = stdout.match(/InstallPath\s+REG_SZ\s+(.+)/);
    if (found) return found[1].trim();
  }
  return null;
}

/** A shim on PATH, as Scoop makes them, says nothing about the installation, but git itself knows it. */
async function gitBehindShim(): Promise<string | null> {
  const [git] = findOnPath("git.exe");
  if (!git) return null;
  // It answers with `<installation>/mingw64/libexec/git-core`.
  const { code, stdout } = await run(git, ["--exec-path"]);
  return code === 0 ? join(stdout.trim(), "..", "..", "..") : null;
}

/** `bash.exe` of Git for Windows; the one on PATH is usually the entry to WSL. */
export async function findGitBash(): Promise<string | null> {
  // git.exe is in `cmd`, `bin` or `mingw64\bin` of the installation.
  const nearGit = findOnPath("git.exe").flatMap((git) => [dirname(dirname(git)), dirname(dirname(dirname(git)))]);
  const roots = [...nearGit, ...programFolders().map((folder) => join(folder, "Git"))];
  const isInstallation = (root: string) => exists(join(root, "git-bash.exe")) && exists(join(root, "bin", "bash.exe"));
  let root = roots.find(isInstallation);
  root ??=
    [await registeredGit(), await gitBehindShim()].find((found) => found !== null && isInstallation(found)) ??
    undefined;
  return root ? join(root, "bin", "bash.exe") : null;
}

export function findEditor(): string {
  const code = findOnPath("code.cmd").map((script) => join(dirname(dirname(script)), "Code.exe"));
  const usual = programFolders().map((folder) => join(folder, "Microsoft VS Code", "Code.exe"));
  const notepad = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "notepad.exe");
  return [...code, ...usual].find(exists) ?? notepad;
}

export function findPwsh(): string | null {
  const usual = programFolders().map((folder) => join(folder, "PowerShell", "7", "pwsh.exe"));
  return [...findOnPath("pwsh.exe"), ...usual.filter(exists)][0] ?? null;
}

/**
 * Scripts, as npm makes them, only run in cmd. It gets the whole path: for a bare name it would look into the folder of
 * the project first, where anybody may have put such a file.
 */
export function startOf([program = "", ...args]: string[]): ProgramStart | undefined {
  const isPath = /[\\/]/.test(program);
  const find = (name: string) =>
    (isPath ? [name].filter((path) => isAbsolute(path) && exists(path)) : findOnPath(name))[0];
  const exe = /\.exe$/i.test(program) ? find(program) : find(`${program}.exe`);
  if (exe) return { command: exe, args };
  const names = [program, `${program}.cmd`, `${program}.bat`].filter((name) => /\.(cmd|bat)$/i.test(name));
  const script = names.map(find).find((path) => path !== undefined);
  if (!script) return undefined;
  // With /s cmd takes off only the outer pair of quotes.
  const line = `"${[script, ...args].map(quoteForCmd).join(" ")}"`;
  return { command: process.env.ComSpec ?? "cmd.exe", args: ["/d", "/s", "/c", line], isQuoted: true };
}
