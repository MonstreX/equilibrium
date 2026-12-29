import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { unpackedSize } from "../../scripts/unpacked";
import { filesOf, writeNotes } from "../../scripts/whats-new";
import { ABOUT, exchange, InstallationError, install, makeRoom } from "../../src/main/env/installation";
import { unpack } from "../../src/main/env/unpack";
import { folder } from "../../src/main/update/folder";
import { placementOf } from "../../src/main/update/placement";
import { notesFrom } from "../../src/main/update/release";
import { LOG, type Order, PROBLEM, READY, swap } from "../../src/main/update/swap";
import { setLanguage } from "../../src/shared/texts";

// Every exchange asks PowerShell for the running programs, and it starts slowly on a busy computer.
vi.setConfig({ testTimeout: 40_000 });

const isWindows = process.platform === "win32";
const PROGRAM = isWindows ? "app.exe" : "app";
const FAST = { starts: 0, stays: 0, again: 10 };
const REMOVE = { recursive: true, force: true, maxRetries: 10, retryDelay: 200 };

let root: string;
let target: string;
let data: string;

/** A folder like that of the app, with a program that does nothing. */
function build(name: string, version: string): string {
  const place = join(root, name);
  mkdirSync(join(place, "resources", "app", "out", "main"), { recursive: true });
  writeFileSync(join(place, ABOUT), JSON.stringify({ version }));
  writeFileSync(join(place, PROGRAM), version);
  writeFileSync(join(place, "icudtl.dat"), "data");
  writeFileSync(join(place, "resources", "app", "package.json"), "{}");
  writeFileSync(join(place, "resources", "app", "out", "main", "update-helper.js"), "");
  return place;
}

/** As `scripts/release.ts` packs it. */
function packed(name: string, version: string): string {
  build(name, version);
  const file = isWindows ? `${name}.zip` : `${name}.tar.gz`;
  const tar = isWindows ? join(process.env.WINDIR ?? "C:\\Windows", "System32", "tar.exe") : "tar";
  execFileSync(tar, [...(isWindows ? ["-a", "-c"] : ["-z", "-c"]), "-f", file, name], { cwd: root });
  rmSync(join(root, name), REMOVE);
  // The folder of a user may have any name, and the tar of Windows does not know all letters.
  const place = join(data, `пакет ü 名${isWindows ? ".zip" : ".tar.gz"}`);
  renameSync(join(root, file), place);
  return place;
}

const versionOf = (place: string) => JSON.parse(readFileSync(join(place, ABOUT), "utf8")).version;
const sized = (size: number) => ({ for: "here", name: "x", url: "x", sha256: "x", size, unpacked: size });
const copy = () => ({ program: join(target, PROGRAM), args: [], data });

/** The order of an app for the build beside it, which counts from now on. */
function order(change: Partial<Order> = {}): Order {
  writeFileSync(join(data, READY), "this one");
  return { target, name: PROGRAM, data, token: "this one", args: null, ...change };
}

/** A build in the place for the next one. */
function next(version: string): void {
  writeFileSync(join(makeRoom(target), ABOUT), JSON.stringify({ version }));
}

const problem = () => JSON.parse(readFileSync(join(data, PROBLEM), "utf8"));

beforeEach(() => {
  setLanguage("en");
  root = mkdtempSync(join(tmpdir(), "ade-update-"));
  target = join(root, "Мой ü 名", "App");
  data = join(root, "data");
  mkdirSync(join(root, "Мой ü 名"));
  mkdirSync(data);
  install(build("first", "0.1.0"), target);
});
afterEach(() => rmSync(root, REMOVE));

it("installs into a folder with any letters, everything that is in the build", () => {
  const files = readdirSync(target, { recursive: true, encoding: "utf8" });
  expect(files).toContain(join("resources", "app", "out", "main", "update-helper.js"));
  expect([versionOf(target), readFileSync(join(target, PROGRAM), "utf8")]).toEqual(["0.1.0", "0.1.0"]);
  // Nothing has got into a folder with another name.
  expect(readdirSync(root).sort()).toEqual(["data", "first", "Мой ü 名"].sort());
});

it("knows how a copy was installed, and that the sources do not update themselves", async () => {
  const own = await placementOf(copy());
  expect(own?.takes).toBe(`${isWindows ? "windows" : "linux"}-${process.arch}`);
  expect(await placementOf({ ...copy(), program: join(root, PROGRAM) })).toBeNull();
});

it("prepares the new build beside the app, which stays as it is until its end", async () => {
  const place = folder("here", copy());
  await place.prepare(sized(1000));
  await place.place(packed("second", "0.2.0"), "0.2.0");
  expect([versionOf(target), versionOf(`${target}.new`)]).toEqual(["0.1.0", "0.2.0"]);
  const [helper] = readdirSync(data).filter((name) => name.startsWith("helper-"));
  expect(readdirSync(join(data, helper)).sort()).toEqual([PROGRAM, "icudtl.dat", "resources"].sort());
  const token = readFileSync(join(data, READY), "utf8");
  await swap({ target, name: PROGRAM, data, token, args: null }, FAST);
  expect([versionOf(target), versionOf(`${target}.previous`)]).toEqual(["0.2.0", "0.1.0"]);
  expect([existsSync(`${target}.new`), existsSync(join(data, PROBLEM))]).toEqual([false, false]);
  // The build is whole, also what lies deeper in it.
  expect(statSync(join(target, "resources", "app", "package.json")).size).toBe(2);
});

it("refuses an archive of another version and a damaged one, and leaves nothing behind", async () => {
  const place = folder("here", copy());
  await place.prepare(sized(1000));
  await expect(place.place(packed("second", "0.3.0"), "0.2.0")).rejects.toThrow("damaged");
  const torn = join(data, "torn.zip");
  writeFileSync(torn, "not an archive");
  await expect(place.place(torn, "0.2.0")).rejects.toThrow();
  await place.clear();
  expect(readdirSync(join(root, "Мой ü 名"))).toEqual(["App"]);
  expect(readdirSync(data).filter((name) => name.startsWith("helper-"))).toEqual([]);
  expect(versionOf(target)).toBe("0.1.0");
});

it("says before the download that there is too little space, or a folder of somebody else in the way", async () => {
  const place = folder("here", copy());
  await expect(place.prepare(sized(1e15))).rejects.toThrow("not enough free space");
  await place.clear();
  mkdirSync(`${target}.new`);
  writeFileSync(join(`${target}.new`, "own.txt"), "of the user");
  await expect(place.prepare(sized(1))).rejects.toMatchObject({ obstacle: "foreign" });
  await place.clear();
  expect(readFileSync(join(`${target}.new`, "own.txt"), "utf8")).toBe("of the user");
});

it("unpacks what is in the only folder of the archive", async () => {
  const to = join(root, "out");
  mkdirSync(to);
  await unpack(packed("second", "0.2.0"), to);
  expect(versionOf(to)).toBe("0.2.0");
});

it("leaves the app as it is while it is open, and tells why", async () => {
  const [program, args] = isWindows
    ? [join(process.env.WINDIR ?? "C:\\Windows", "System32", "PING.EXE"), ["-n", "60", "127.0.0.1"]]
    : ["/usr/bin/sleep", ["60"]];
  copyFileSync(program, join(target, "running.exe"));
  const run = spawn(join(target, "running.exe"), args, { cwd: root, stdio: "ignore", windowsHide: true });
  try {
    await once(run, "spawn");
    next("0.2.0");
    await swap(order(), FAST);
    expect(versionOf(target)).toBe("0.1.0");
    expect(problem()).toMatchObject({ obstacle: "open" });
    // It waits for the end of the app.
    const ended = once(run, "exit");
    setTimeout(() => run.kill(), 500);
    await swap(order(), { ...FAST, stays: 30_000 });
    await ended;
    expect(versionOf(target)).toBe("0.2.0");
  } finally {
    run.kill();
  }
});

it("never puts an unfinished build in place", async () => {
  makeRoom(target);
  expect(() => exchange(target)).toThrow(InstallationError);
  await swap(order(), FAST);
  expect(problem()).toMatchObject({ obstacle: "missing" });
  expect([versionOf(target), existsSync(join(target, PROGRAM))]).toEqual(["0.1.0", true]);
});

it("does nothing for an order of an app that was opened again and has begun another update", async () => {
  const place = folder("here", copy());
  await place.prepare(sized(1000));
  await place.place(packed("second", "0.2.0"), "0.2.0");
  const token = readFileSync(join(data, READY), "utf8");
  const old = { target, name: PROGRAM, data, token, args: null };
  await place.prepare(sized(1000));
  // It is being unpacked, and its description is there already.
  writeFileSync(join(`${target}.new`, ABOUT), JSON.stringify({ version: "0.3.0" }));
  await swap(old, FAST);
  expect([versionOf(target), existsSync(join(data, PROBLEM))]).toEqual(["0.1.0", false]);
});

it("goes on with a build that was ready, and only with a whole one of that version", async () => {
  const before = folder("here", copy());
  await before.prepare(sized(1000));
  await before.place(packed("second", "0.2.0"), "0.2.0");
  const token = readFileSync(join(data, READY), "utf8");
  // The computer was switched off, and this is the next run.
  const after = folder("here", copy());
  expect(await after.resume("0.3.0")).toBe(false);
  expect(await after.resume("0.2.0")).toBe(true);
  await swap({ target, name: PROGRAM, data, token, args: null }, FAST);
  expect(versionOf(target)).toBe("0.1.0");
  await swap({ target, name: PROGRAM, data, token: readFileSync(join(data, READY), "utf8"), args: null }, FAST);
  expect(versionOf(target)).toBe("0.2.0");
  // Without the mark nobody knows whether it was unpacked to its end.
  next("0.3.0");
  rmSync(join(data, READY));
  expect(await after.resume("0.3.0")).toBe(false);
  await after.clear();
  expect(existsSync(`${target}.new`)).toBe(false);
});

it("starts the app again, also the old one if there is no new build", async () => {
  const script = join(root, "started.cjs");
  const mark = join(root, "started.txt");
  writeFileSync(script, `require("node:fs").writeFileSync(${JSON.stringify(mark)}, "yes")`);
  // Node itself plays the app; the folder is that of an installation, but nothing is taken from it.
  const name = isWindows ? "node.exe" : "node";
  copyFileSync(process.execPath, join(target, name));
  await swap(order({ name, args: [script] }), FAST);
  expect(problem()).toMatchObject({ obstacle: "missing" });
  await vi.waitFor(() => expect(readFileSync(mark, "utf8")).toBe("yes"), 15_000);
  // Also if the reason cannot be written down.
  for (const file of [mark, join(data, PROBLEM)]) rmSync(file);
  mkdirSync(join(data, PROBLEM));
  await swap(order({ name, args: [script] }), FAST);
  await vi.waitFor(() => expect(readFileSync(mark, "utf8")).toBe("yes"), 15_000);
  // The log is only that of the helper: the app would fill it for as long as it runs.
  expect(existsSync(join(data, LOG))).toBe(false);
});

it("finishes an exchange that was interrupted between its two moves", () => {
  next("0.2.0");
  renameSync(target, `${target}.previous`);
  exchange(target);
  expect([versionOf(target), versionOf(`${target}.previous`)]).toEqual(["0.2.0", "0.1.0"]);
  expect(() => exchange(target)).toThrow("no new build");
});

const NOTES = join(import.meta.dirname, "../../resources/whats-new.json");
const about = JSON.parse(readFileSync(join(import.meta.dirname, "../../package.json"), "utf8"));

it("has a description of this version that the app understands, in every language", () => {
  const notes = notesFrom(readFileSync(NOTES, "utf8"));
  expect(notes?.version).toBe(about.version);
  const texts = [notes?.title, ...(notes?.sections.flatMap(({ points }) => points) ?? [])];
  expect(texts.length).toBeGreaterThan(1);
  for (const text of texts) expect([text?.en.trim(), text?.ru.trim()]).not.toContain("");
});

it("makes the file of a release from the packages that are there", async () => {
  const app = { name: about.productName, version: about.version };
  const names = filesOf(app.name, app.version);
  const content = gzipSync(Buffer.alloc(5000));
  writeFileSync(join(data, names["linux-x64"]), content);
  const missing = await writeNotes(NOTES, data, app, unpackedSize);
  expect(missing).toEqual([names["windows-x64"], names["linux-x64-deb"]]);
  const { files, version } = JSON.parse(readFileSync(join(data, "whats-new.json"), "utf8"));
  const sha256 = createHash("sha256").update(content).digest("hex");
  expect(version).toBe(about.version);
  expect(files).toEqual([{ for: "linux-x64", name: names["linux-x64"], size: content.length, unpacked: 5000, sha256 }]);
  await expect(writeNotes(NOTES, data, { ...app, version: "9.9.9" }, unpackedSize)).rejects.toThrow("9.9.9");
});

it("knows what a package takes when it is unpacked, on every system", async () => {
  // As `dpkg-deb` writes it: the parts one after another, each behind a head of 60 letters.
  const part = (name: string, content: Buffer) => {
    const head = `${name.padEnd(48)}${String(content.length).padEnd(10)}\`\n`;
    return Buffer.concat([Buffer.from(head), content, Buffer.alloc(content.length % 2, "\n")]);
  };
  const control = gzipSync(Buffer.from("Package: x\nInstalled-Size: 12\nPriority: optional\n"));
  const parts = [part("debian-binary", Buffer.from("2.0")), part("control.tar.gz", control)];
  const deb = join(data, "x.deb");
  writeFileSync(deb, Buffer.concat([Buffer.from("!<arch>\n"), ...parts]));
  expect(await unpackedSize(deb)).toBe(12 * 1024);
  const whole = await unpackedSize(packed("second", "0.2.0"));
  // The description, the program with its version, `icudtl.dat`, `package.json`, and an empty file.
  if (isWindows) expect(whole).toBe(JSON.stringify({ version: "0.2.0" }).length + 5 + 4 + 2);
  else expect(whole).toBeGreaterThan(0);
});
