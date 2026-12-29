import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as run from "../../src/main/env/run";
import { existingFiles, ignoredFiles } from "../../src/main/files/browse";
import { gitDiff } from "../../src/main/git/git";
import { FileDesk } from "../../src/main/ipc/files";
import { Store } from "../../src/main/store";
import { parsePatch } from "../../src/renderer/files/patch";
import type { Project } from "../../src/shared/types";
import { inLinux, LINUX } from "./harness";

vi.mock("../../src/main/env/run", async (original) => {
  const real = await original<typeof import("../../src/main/env/run")>();
  return { ...real, runIn: vi.fn(real.runIn) };
});

const env = LINUX;
let folder: string;
let data: string;
beforeAll(() => {
  folder = inLinux("mktemp -d /tmp/ade-test-XXXXXX");
  data = mkdtempSync(join(tmpdir(), "ade-test-"));
  inLinux(
    `cd ${folder} && mkdir -p app/real && echo b > app/real/b.txt && ln -s real/b.txt app/l.txt && ln -s app way`,
  );
});
afterAll(() => {
  inLinux(`rm -rf ${folder}`);
  rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe("a project in WSL", () => {
  it("shows a file in the Explorer that is itself a link of Linux", async () => {
    const store = new Store(data, () => undefined);
    store.update((state) => state.projects.push({ id: "p", env, path: `${folder}/app` } as Project));
    const desk = new FileDesk(store, { look: async () => undefined });
    expect(await desk.placeOnDisk("p", "l.txt")).toMatch(/\\app\\l\.txt$/);
    await expect(desk.placeOnDisk("p", "gone.txt")).rejects.toThrow("File not found");
    store.flush();
  });

  it("does not ask Linux about every word when the project itself lies behind a link", async () => {
    const words = Array.from({ length: 40 }, (_, index) => `word${index}.txt`);
    vi.mocked(run.runIn).mockClear();
    const found = await existingFiles(env, `${folder}/way`, [...words, "real/b.txt", `${folder}/way/l.txt`]);
    expect(found).toEqual([...words.map(() => null), "real/b.txt", "l.txt"]);
    // One for the project and one for the file that is a link.
    expect(vi.mocked(run.runIn).mock.calls.length).toBeLessThanOrEqual(2);
  });

  it("reads the changes without writing the index", async () => {
    const git = "git -c user.name=t -c user.email=t@test";
    inLinux(
      `cd ${folder}/app && git init -q && git add . && ${git} commit -qm first && touch -d 2020-01-01 real/b.txt`,
    );
    inLinux(`cd ${folder}/app && echo c > c.txt && git add c.txt && echo d >> c.txt`);
    const index = () => inLinux(`stat -c %y ${folder}/app/.git/index`);
    const before = index();
    expect(parsePatch((await gitDiff(env, `${folder}/app`, null)).text).map(({ path }) => path)).toEqual(["c.txt"]);
    expect(index()).toBe(before);
  });

  it("asks git about open files only in their own folders", async () => {
    inLinux(`cd ${folder}/app && echo '*.tmp' > .gitignore`);
    vi.mocked(run.runIn).mockClear();
    const files = ["a.tmp", "real/b.tmp", "real/b.txt", "gone/c.tmp"];
    expect(await ignoredFiles(env, `${folder}/app`, files)).toEqual(["a.tmp", "real/b.tmp"]);
    // Without such a folder `wsl.exe` would start it in another one.
    for (const [, , args, options] of vi.mocked(run.runIn).mock.calls) {
      expect(args[0]).toBe("-C");
      expect(options?.cwd).toBeUndefined();
    }
  });
});
