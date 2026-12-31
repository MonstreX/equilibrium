// Puts the built core into one archive for servers with Linux (ADR-0015): out/machine.tar.gz. A part of `npm run build`.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { copyLibraries } from "./libraries.ts";
import { ROOT } from "./platform.ts";

const STAGE = join(ROOT, "dist", "machine");
const ARCHIVE = join(ROOT, "out", "machine.tar.gz");
// Not the one of Git, which takes `C:` for the name of another computer.
const TAR =
  process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
/** The process with the window and what puts its new version in place. */
const OF_WINDOW = ["index.js", "update-helper.js"];
/** Of `node-pty`: sources and programs for building it. Every other package keeps its folders. */
const FOR_BUILDING = ["build", "deps", "src", "third_party", "scripts"];

rmSync(STAGE, { recursive: true, force: true });
mkdirSync(STAGE, { recursive: true });
cpSync(join(ROOT, "out", "main"), join(STAGE, "out", "main"), {
  recursive: true,
  filter: (file) => !OF_WINDOW.includes(basename(file)),
});
for (const name of ["shell", "browser"]) {
  cpSync(join(ROOT, "resources", name), join(STAGE, "resources", name), { recursive: true });
}
copyLibraries(STAGE, (system) => system.startsWith("linux-"));
for (const name of FOR_BUILDING) {
  rmSync(join(STAGE, "node_modules", "node-pty", name), { recursive: true, force: true });
}
writeFileSync(join(STAGE, "package.json"), JSON.stringify({ type: "module" }));
execFileSync(TAR, ["-czf", ARCHIVE, "--format=ustar", "-C", STAGE, "."], { stdio: "inherit" });
console.log(`out/machine.tar.gz: ${(statSync(ARCHIVE).size / 1024 / 1024).toFixed(1)} MB`);
