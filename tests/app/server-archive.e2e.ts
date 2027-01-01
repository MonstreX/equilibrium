import { execFileSync } from "node:child_process";
import { globSync, readFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";

const APP = resolve(import.meta.dirname, "../..", process.env.ADE_TEST_APP ?? ".");
// Not the one of Git, which takes `C:` for the name of another computer.
const TAR = process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";

it("has its libraries in the built code, all but the one with native parts", () => {
  const code = globSync("out/main/**/*.js", { cwd: APP }).map((file) => readFileSync(join(APP, file), "utf8"));
  // Whole lines: inside of texts a library has others that it writes into code of its own.
  const asked = code.flatMap((text) =>
    [...text.matchAll(/^import\b[^"'\n]*["']([^"'\n]+)["'];?$/gm)].map(([, name = ""]) => name),
  );
  const others = asked.filter((name) => !name.startsWith(".") && !isBuiltin(name));
  expect([...new Set(others)].sort()).toEqual(["electron", "node-pty"]);
});

it("sends a server only what runs there", () => {
  const list = execFileSync(TAR, ["-tzf", join(APP, "out", "machine.tar.gz")], { encoding: "utf8", maxBuffer: 1e8 });
  const files = list.split(/\r?\n/).map((file) => file.replace(/^\.\//, ""));
  for (const file of ["package.json", "out/main/core.js", "out/main/relay.js"]) expect(files).toContain(file);
  expect(files.filter((file) => file.endsWith("linux-x64/pty.node"))).toHaveLength(1);
  const libraries = files.flatMap((file) => file.match(/^node_modules\/([^/]+)\/$/)?.[1] ?? []);
  expect(libraries.sort()).toEqual(["node-addon-api", "node-pty"]);
  // The window and its updates, libraries of other systems, and the agents, which are those of the user.
  const isStrange = (file: string) =>
    /^out\/(?!main\/)./.test(file) ||
    /^out\/main\/(?:index|update-helper)\.js$/.test(file) ||
    /\.(?:exe|dll|dylib)$/.test(file) ||
    /(?:^|\/)(?:win32|darwin)-(?:x64|arm64)\//.test(file) ||
    /node_modules\/(?:electron|@anthropic-ai\/claude-agent-sdk-|@openai\/codex)/.test(file);
  expect(files.filter(isStrange)).toEqual([]);
});
