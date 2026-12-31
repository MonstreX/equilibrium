import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { Connection } from "../../src/main/env/ssh";
import { boot, bootLine, type Files, NODE } from "../../src/main/machines/boot";
import { NodeFiles } from "../../src/main/machines/node-files";

const root = mkdtempSync(join(tmpdir(), "ade-boot-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("the line for the login shell", () => {
  const names = { build: "abc", folder: ".equilibrium", data: "data", language: "ru" };

  it("holds nothing that another shell than sh would read in its own way", () => {
    const line = bootLine(names);
    const script = line.slice(line.indexOf("'") + 1, -1);
    expect(line.startsWith("exec sh -c '")).toBe(true);
    // `csh` does not take a line break either.
    expect(script).not.toMatch(/['\\!\n]/);
  });

  it("takes only plain names", () => {
    expect(() => bootLine({ ...names, data: "x'; rm -rf ~ #" })).toThrow("Wrong name");
  });
});

describe("a machine at the other end", () => {
  const app = join(root, "app.tar.gz");
  const node = join(root, "node.tar.gz");
  writeFileSync(app, "the core");
  writeFileSync(node, "node");
  const mark = (facts: string) => `Welcome!\nmotd\n\nequilibrium-machine ${facts}\n`;
  const debian = "os=Linux cpu=x86_64 libc=2.41";

  function connect(...said: string[]) {
    const [stdin, stdout] = [new PassThrough(), new PassThrough()];
    for (const text of said) stdout.write(text);
    const files = { app, node: vi.fn<Files["node"]>(async () => node) };
    const installing = vi.fn();
    const at = vi.fn();
    const steps = { spoken: () => undefined, installing, at };
    const booted = boot({ stdin, stdout } as unknown as Connection, files, steps);
    return { stdin, stdout, files, installing, at, booted };
  }

  it("gets only what it does not have, each with its length", async () => {
    const both = connect(mark(`${debian} node=0 app=0`));
    expect(await both.booted).toBe(true);
    expect(both.files.node).toHaveBeenCalledWith("x64", expect.any(Function));
    expect(both.stdin.read().toString()).toBe("4\nnode8\nthe core");

    const newer = connect(mark(`${debian} node=1 app=0`));
    await newer.booted;
    expect(newer.files.node).not.toHaveBeenCalled();
    expect(newer.stdin.read().toString()).toBe("8\nthe core");
  });

  it("tells how far it is, and counts both files as one way", async () => {
    const { files, at, booted } = connect(mark(`${debian} node=0 app=0`));
    files.node.mockImplementation(async (_cpu, loaded) => {
      loaded(3, 9);
      return node;
    });
    await booted;
    expect(at.mock.calls.map(([progress]) => progress)).toEqual([
      { step: "load", done: 3, all: 9 },
      { step: "copy", done: 4, all: 12 },
      { step: "copy", done: 12, all: 12 },
      { step: "start" },
    ]);
  });

  it("gets nothing more when the user has given up during the download", async () => {
    const { stdin, files, at, booted } = connect(mark(`${debian} node=0 app=0`));
    files.node.mockImplementation(async () => {
      stdin.end();
      return node;
    });
    expect(await booted).toBe(false);
    expect(at).not.toHaveBeenCalled();
  });

  it("gets nothing if it has everything, and what it says next stays for the reader", async () => {
    const line = mark(`${debian} node=1 app=1`);
    const ready = connect(line.slice(0, 40), `${line.slice(40)}{"beat":true}\n`);
    expect(await ready.booted).toBe(true);
    expect(ready.installing).not.toHaveBeenCalled();
    expect(ready.stdin.read()).toBeNull();
    expect(ready.stdout.read().toString()).toBe('{"beat":true}\n');
  });

  it.each([
    "os=Darwin cpu=arm64 libc=",
    "os=Linux cpu=armv7l libc=2.41",
    "os=Linux cpu=x86_64 libc=",
    "os=Linux cpu=x86_64 libc=2.27",
  ])("is refused before anything is copied: %s", async (facts) => {
    const { booted, stdin, installing } = connect(mark(`${facts} node=0 app=0`));
    await expect(booted).rejects.toThrow("not supported");
    expect(installing).not.toHaveBeenCalled();
    expect(stdin.read()).toBeNull();
  });

  it("may be gone before it has said anything", async () => {
    const { booted, stdout } = connect("Permission denied\n");
    stdout.destroy();
    expect(await booted).toBe(false);
  });
});

describe("Node.js for the machines", () => {
  it("is not used with another checksum, and nothing of it stays", async () => {
    const folder = join(root, "bad");
    const nodes = new NodeFiles(folder, async () => new Response("something else"));
    await expect(nodes.get("x64")).rejects.toThrow("another checksum");
    expect(existsSync(folder)).toBe(false);
  });

  it("is loaded once for two machines, and not again", async () => {
    const sum = NODE.sums.x64;
    const text = "node";
    const load = vi.fn(async () => new Response(text));
    const sums = NODE.sums as { x64: string };
    sums.x64 = createHash("sha256").update(text).digest("hex");
    try {
      const folder = join(root, "good");
      const nodes = new NodeFiles(folder, load);
      const [one, two] = await Promise.all([nodes.get("x64"), nodes.get("x64")]);
      expect(one).toBe(two);
      expect(await new NodeFiles(folder, load).get("x64")).toBe(one);
      expect(load).toHaveBeenCalledTimes(1);
      expect(readdirSync(folder)).toHaveLength(1);
    } finally {
      sums.x64 = sum;
    }
  });

  it("tells everybody who waits how much has arrived", async () => {
    const parts = ["abc", "de"].map((text) => new TextEncoder().encode(text));
    const body = () => new ReadableStream({ pull: (to) => (parts.length ? to.enqueue(parts.shift()) : to.close()) });
    const nodes = new NodeFiles(
      join(root, "told"),
      async () => new Response(body(), { headers: { "content-length": "5" } }),
    );
    const [one, two] = [vi.fn(), vi.fn()];
    const both = [nodes.get("x64", one), nodes.get("x64", two)];
    await Promise.allSettled(both);
    expect(one.mock.calls.slice(-2)).toEqual([
      [3, 5],
      [5, 5],
    ]);
    expect(two.mock.calls).toEqual(one.mock.calls);
  });

  it("tells one who comes later how far it is", async () => {
    let end: () => void = () => undefined;
    const body = new ReadableStream({
      start(to) {
        to.enqueue(new TextEncoder().encode("abc"));
        end = () => to.close();
      },
    });
    const nodes = new NodeFiles(join(root, "later"), async () => new Response(body));
    const [first, later] = [vi.fn(), vi.fn()];
    const one = nodes.get("x64", first);
    await vi.waitUntil(() => first.mock.calls.length === 2);
    const two = nodes.get("x64", later);
    expect(later.mock.calls).toEqual([[3, undefined]]);
    end();
    await Promise.allSettled([one, two]);
  });

  /** As `fetch` does it: what is under way fails when it is given up. */
  const gone = (signal: AbortSignal) =>
    new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted"))));
  it.each([
    ["before the answer", (signal: AbortSignal) => gone(signal)],
    ["in the middle", async (signal: AbortSignal) => new Response(new ReadableStream({ pull: () => gone(signal) }))],
  ])("gives up a download that falls silent %s, and another attempt begins anew", async (_, answer) => {
    const load = vi.fn((_url: string, signal: AbortSignal): Promise<Response> => answer(signal));
    const nodes = new NodeFiles(join(root, "silent"), load, 20);
    await expect(nodes.get("x64")).rejects.toThrow("stopped answering");
    await expect(nodes.get("x64")).rejects.toThrow("stopped answering");
    expect(load.mock.calls.map(([, signal]) => signal.aborted)).toEqual([true, true]);
  });

  it("says why it could not be loaded", async () => {
    const nodes = new NodeFiles(join(root, "none"), async () => new Response("", { status: 404, statusText: "Gone" }));
    await expect(nodes.get("arm64")).rejects.toThrow("404 Gone");
  });
});
