import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const HERE = import.meta.dirname;
/** Folder that comes first on PATH of every app under test. */
export const AGENTS_DIR = resolve(HERE, "../../test-results/agents");

/** Builds the stand-in for Claude Code once for all test files. On Windows it has to be a real program: there the app starts no scripts. */
export default function setup(): void {
  rmSync(AGENTS_DIR, { recursive: true, force: true });
  mkdirSync(AGENTS_DIR, { recursive: true });
  for (const script of ["fake-chat.mjs", "fake-mcp.mjs"]) copyFileSync(join(HERE, script), join(AGENTS_DIR, script));
  if (process.platform !== "win32") {
    const script = readFileSync(join(HERE, "fake-claude.mjs"), "utf8").replaceAll("\r", "");
    writeFileSync(join(AGENTS_DIR, "claude"), script, { mode: 0o755 });
    // The user's own agents may lie beside Node, so its folder must not be on PATH.
    symlinkSync(process.execPath, join(AGENTS_DIR, "node"));
    return;
  }
  const [source, target] = [join(HERE, "fake-claude.cs"), join(AGENTS_DIR, "claude.exe")];
  const command = `Add-Type -Path '${source}' -OutputAssembly '${target}' -OutputType ConsoleApplication`;
  execFileSync("powershell.exe", ["-NoProfile", "-Command", command], { stdio: "inherit" });
}
