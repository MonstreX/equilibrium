import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const HERE = import.meta.dirname;
/** Folder that comes first on PATH of every app under test. */
export const AGENTS_DIR = resolve(HERE, "../../test-results/agents");

/** Builds the stand-ins for Claude Code and for `gh` once for all test files. On Windows it has to be a real program: there the app starts no scripts. */
export default function setup(): void {
  rmSync(AGENTS_DIR, { recursive: true, force: true });
  mkdirSync(AGENTS_DIR, { recursive: true });
  for (const script of ["fake-chat.mjs", "fake-mcp.mjs"]) copyFileSync(join(HERE, script), join(AGENTS_DIR, script));
  if (process.platform !== "win32") {
    const script = readFileSync(join(HERE, "fake-claude.mjs"), "utf8").replaceAll("\r", "");
    writeFileSync(join(AGENTS_DIR, "claude"), script, { mode: 0o755 });
    const gh = readFileSync(join(HERE, "fake-gh.mjs"), "utf8").replaceAll("\r", "");
    writeFileSync(join(AGENTS_DIR, "gh"), gh, { mode: 0o755 });
    // The user's own agents may lie beside Node, so its folder must not be on PATH.
    symlinkSync(process.execPath, join(AGENTS_DIR, "node"));
    return;
  }
  const build = (source: string, target: string) =>
    `Add-Type -Path '${join(HERE, source)}' -OutputAssembly '${join(AGENTS_DIR, target)}' -OutputType ConsoleApplication`;
  const command = `${build("fake-claude.cs", "claude.exe")}; ${build("fake-gh.cs", "gh.exe")}`;
  execFileSync("powershell.exe", ["-NoProfile", "-Command", command], { stdio: "inherit" });
}
