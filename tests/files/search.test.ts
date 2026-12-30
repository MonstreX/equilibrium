import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { host } from "../../src/main/env/host";
import { pickFiles, searchFiles } from "../../src/main/files/search";

describe("pickFiles", () => {
  const files = ["src/app/main.ts", "docs/main/read.md", "main.ts", "src/domain.ts"];

  it("puts the name of the file before its folder", () => {
    expect(pickFiles(files, "MAIN")).toEqual(["main.ts", "src/app/main.ts", "src/domain.ts", "docs/main/read.md"]);
  });

  it("understands a path typed with backslashes", () => {
    expect(pickFiles(files, "app\\ma")).toEqual(["src/app/main.ts"]);
  });
});

describe("searchFiles", () => {
  it("finds known and new files, but none that is gone from the disk", async () => {
    const root = mkdtempSync(join(tmpdir(), "ade-search-"));
    const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args]);
    git("init", "-q");
    for (const name of ["known.ts", "gone.ts"]) writeFileSync(join(root, name), "x");
    git("add", ".");
    rmSync(join(root, "gone.ts"));
    writeFileSync(join(root, "new.ts"), "x");
    expect((await searchFiles(host.env, root, ".ts")).sort()).toEqual(["known.ts", "new.ts"]);
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
});
