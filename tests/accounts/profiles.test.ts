import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as files from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { createAccount } from "../../src/main/accounts/profiles";
import { Store } from "../../src/main/store";

vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof files>();
  return { ...real, link: vi.fn(real.link), symlink: vi.fn(real.symlink), copyFile: vi.fn(real.copyFile) };
});

// The app finds the home folder once.
const root = mkdtempSync(join(tmpdir(), "ade-profiles-"));
vi.stubEnv("USERPROFILE", root);
let store: Store;
const tell = vi.fn();
const add = () => createAccount(store, { provider: "codex", env: "win", name: "New" }, tell);
const refuse = (code: string) => async () => {
  throw Object.assign(new Error(code), { code });
};

beforeEach(() => {
  for (const name of [".codex", ".codex-new", "data"]) rmSync(join(root, name), { recursive: true, force: true });
  store = new Store(join(root, "data"), () => undefined);
  mkdirSync(join(root, ".codex", "skills", "one"), { recursive: true });
  writeFileSync(join(root, ".codex", "AGENTS.md"), "rules");
  writeFileSync(join(root, ".codex", "skills", "one", "SKILL.md"), "skill");
  tell.mockClear();
});
afterAll(() => {
  store.flush();
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

it("copies the common rules that lie on another disk, and says so", async () => {
  vi.mocked(files.link).mockImplementationOnce(refuse("EXDEV"));
  vi.mocked(files.symlink).mockImplementationOnce(refuse("EPERM"));
  const { dir } = await add();
  expect(readFileSync(join(dir ?? "", "AGENTS.md"), "utf8")).toBe("rules");
  expect(readFileSync(join(dir ?? "", "skills", "one", "SKILL.md"), "utf8")).toBe("skill");
  expect(tell).toHaveBeenCalledWith(expect.stringContaining("shared rules were copied"));
});

it("leaves nothing behind if the profile cannot be finished", async () => {
  // The first link is that of a skill.
  vi.mocked(files.symlink).mockImplementationOnce(async (target, path, type) => {
    const { symlink } = await vi.importActual<typeof files>("node:fs/promises");
    await symlink(target, path, type);
    throw new Error("The disk is full");
  });
  await expect(add()).rejects.toThrow("The disk is full");
  expect(existsSync(join(root, ".codex-new"))).toBe(false);
  expect(store.state.accounts).toEqual([]);
  // The links go, but not what they lead to.
  expect(readFileSync(join(root, ".codex", "skills", "one", "SKILL.md"), "utf8")).toBe("skill");
  expect(readFileSync(join(root, ".codex", "AGENTS.md"), "utf8")).toBe("rules");
  expect((await add()).dir).toBe(join(root, ".codex-new"));
});
