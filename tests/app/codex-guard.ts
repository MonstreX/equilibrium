import { copyFileSync, linkSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { findCodex } from "../../src/main/agents/codex/program";
import { findOnPath } from "../../src/main/env/on-path";

const PACKAGE = join("node_modules", "@openai", "codex");

/**
 * For a Codex in a test: with each new profile it looks at GitHub for plugins and skills, which answers an address only
 * 60 times an hour. Nobody listens there; the stand-in for the model needs no proxy.
 */
export const NO_NETWORK = {
  ...{ HTTPS_PROXY: "http://127.0.0.1:9", https_proxy: "http://127.0.0.1:9" },
  ...{ NO_PROXY: "127.0.0.1,localhost", no_proxy: "127.0.0.1,localhost" },
};

/** Refuses to start under any profile but one of a test: without `CODEX_HOME` Codex takes the user's own one. */
const guard = (real: string) => `
import { existsSync } from "node:fs";
import { join } from "node:path";
const home = process.env.CODEX_HOME ?? "";
if (!/[\\\\/]ade-test-[^\\\\/]+[\\\\/]home[\\\\/]/.test(home) || !existsSync(join(home, "config.toml"))) {
  console.error("REFUSED: not a profile of a test: [" + home + "]");
  process.exit(3);
}
await import(${JSON.stringify(pathToFileURL(real).href)});
`;

/**
 * Puts the real Codex into `folder` the way npm does, with the guard in front of it. The app itself starts the program
 * behind the scripts, and always names the profile.
 */
export function installCodex(folder: string): void {
  Object.assign(process.env, NO_NETWORK);
  const exe = findCodex();
  const [script] = findOnPath("codex.cmd");
  if (!exe || !script) throw new Error("These tests need Codex installed with npm.");
  const real = dirname(script);
  const [bin, program] = [join(folder, PACKAGE, "bin"), join(folder, relative(real, exe))];
  for (const made of [bin, dirname(program)]) mkdirSync(made, { recursive: true });
  for (const name of ["codex", "codex.cmd", "codex.ps1"]) copyFileSync(join(real, name), join(folder, name));
  writeFileSync(join(folder, PACKAGE, "package.json"), '{ "type": "module" }');
  writeFileSync(join(bin, "codex.js"), guard(join(real, PACKAGE, "bin", "codex.js")));
  try {
    // It is large, and to remove a link does no harm to the program.
    linkSync(exe, program);
  } catch {
    // The folder is on another disk.
    copyFileSync(exe, program);
  }
}
