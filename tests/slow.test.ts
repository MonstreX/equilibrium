import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SlowLog } from "../src/main/slow";

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "ade-slow-"));
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(folder, { recursive: true });
});

it("notes only the calls that keep the user waiting", async () => {
  const file = join(folder, "app.log");
  const log = new SlowLog(file);
  const after = (ms: number) => new Promise((done) => setTimeout(done, ms, "answer"));
  const quick = log.watch("listDir", after(2900));
  const slow = log.watch("readFile", after(5000));
  await vi.advanceTimersByTimeAsync(3000);
  expect(readFileSync(file, "utf8")).toMatch(/^\S+ readFile: no answer for 3000 ms\n$/);
  await vi.advanceTimersByTimeAsync(2000);
  expect(await quick).toBe("answer");
  expect(await slow).toBe("answer");
  const lines = readFileSync(file, "utf8").trim().split("\n");
  expect(lines).toHaveLength(2);
  expect(lines[1]).toContain("readFile: answered after 5000 ms");
});

it("begins a new file when the old one is full and keeps the old one", () => {
  const file = join(folder, "app.log");
  writeFileSync(file, "x".repeat(1_000_001));
  new SlowLog(file).note("newest");
  expect(readFileSync(file, "utf8")).toMatch(/^\S+ newest\n$/);
  expect(readFileSync(join(folder, "app.previous.log"), "utf8")).toHaveLength(1_000_001);
});

it("passes a failure on, also if the file cannot be written", async () => {
  const log = new SlowLog(folder);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const failing = log.watch("gitStatus", Promise.reject(new Error("no git")));
  await expect(failing).rejects.toThrow("no git");
  expect(() => log.note("anything")).not.toThrow();
});
