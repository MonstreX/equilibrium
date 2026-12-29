import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { Texts } from "../../src/main/chat/texts";

/** Stands in for the thread with the index: it answers with what it was asked, or as the query says. */
const SCRIPT = `
import { parentPort, workerData } from "node:worker_threads";
const readings = new Set();
parentPort.on("message", ({ stop, id, method, args }) => {
  if (stop !== undefined) {
    if (readings.delete(stop)) parentPort.postMessage({ id: stop, value: { left: 1, total: 2 } });
  } else if (method === "read") readings.add(id);
  else if (args[0] === "fail") parentPort.postMessage({ id, error: "database is locked" });
  else if (args[0] === "damaged") parentPort.postMessage({ id, error: "malformed", isDamaged: true });
  else if (args[0] === "crash") throw new Error("out of memory");
  else if (args[0] === "end") process.exit(3);
  else parentPort.postMessage({ id, value: [workerData, method, ...args] });
});
`;

let folder: string;
let texts: Texts;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "ade-thread-"));
  writeFileSync(join(folder, "worker.mjs"), SCRIPT);
  texts = new Texts(join(folder, "worker.mjs"), join(folder, "texts.db"));
});
afterEach(async () => {
  await texts.close();
  rmSync(folder, { recursive: true });
});

it("asks the thread and tells what has gone wrong there", async () => {
  const file = join(folder, "texts.db");
  const [one, two] = await Promise.all([texts.find("one"), texts.find("two")]);
  expect([one, two]).toEqual([
    [file, "find", "one"],
    [file, "find", "two"],
  ]);
  await expect(texts.find("fail")).rejects.toThrow("database is locked");
  await expect(texts.find("damaged")).rejects.toThrow("Search again to build it anew");
  expect(await texts.size()).toEqual([file, "size"]);
});

it("starts no thread to forget something if there is no index", async () => {
  await texts.remove({ env: "win", provider: "claude", sessionId: "s" });
  await texts.keep("win", "claude", []);
  await texts.clear();
  expect(await texts.size()).toBe(0);
  // Otherwise the thread would have answered.
  writeFileSync(join(folder, "texts.db"), "");
  expect(await texts.size()).toEqual([join(folder, "texts.db"), "size"]);
});

it("stops a reading, also one that was given up before it began", async () => {
  const own = new AbortController();
  const reading = texts.read([], "claude", own.signal);
  own.abort();
  expect(await reading).toEqual({ left: 1, total: 2 });
  expect(await texts.read([], "claude", own.signal)).toEqual({ left: 1, total: 2 });
});

it("lets nobody wait for a thread that has ended, and starts another one", async () => {
  const waiting = texts.read([], "claude", new AbortController().signal);
  const crash = texts.find("crash");
  await expect(waiting).rejects.toThrow("out of memory");
  await expect(crash).rejects.toThrow("out of memory");
  expect(await texts.find("again")).toContain("again");
  await expect(texts.find("end")).rejects.toThrow("with the code 3");
  expect(await texts.find("again")).toContain("again");
});
