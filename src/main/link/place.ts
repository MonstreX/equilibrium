import { createHash } from "node:crypto";
import { renameSync, rmSync, writeFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { inOneCase } from "@shared/env";
import { z } from "zod";
import { host } from "../env/host";
import { patiently } from "../patiently";

const key = z.object({ pid: z.number().int().positive(), secret: z.string().min(32) });

/** How to reach a running core. Only the user can read this file. */
export type Key = z.infer<typeof key>;

const fileOf = (dataDir: string) => join(dataDir, "core.json");

/** One name for one folder, so a second core for the same state cannot start. */
export function pipeOf(dataDir: string): string {
  const name = createHash("sha256")
    .update(inOneCase(host.env, resolve(dataDir)))
    .digest("hex")
    .slice(0, 32);
  return host.channel(`ade-${name}`);
}

const ATTEMPTS = 20;
const TRY_AGAIN_MS = 100;

/** `null` if there is no file. Another program may hold it for a moment, which does not mean that there is no core. */
async function readPatiently(file: string): Promise<string | null> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await readFile(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      if (attempt === ATTEMPTS) throw error;
      await new Promise((resolve) => setTimeout(resolve, TRY_AGAIN_MS));
    }
  }
}

/** `null` if there is no core, or it has not told yet how to reach it. Fails if nobody can tell. */
export async function readKey(dataDir: string): Promise<Key | null> {
  const text = await readPatiently(fileOf(dataDir));
  if (text === null) return null;
  try {
    return key.parse(JSON.parse(text));
  } catch {
    return null;
  }
}

export function writeKey(dataDir: string, value: Key): void {
  const temporary = `${fileOf(dataDir)}.tmp`;
  // Windows has the rights of the folder instead.
  writeFileSync(temporary, JSON.stringify(value), { mode: 0o600 });
  // An app that looks for the core reads the old key again and again.
  patiently(() => renameSync(temporary, fileOf(dataDir)));
}

/** A key that stays does no harm: nobody listens at the pipe any more, and the next core writes its own. */
export function removeKey(dataDir: string): void {
  try {
    patiently(() => rmSync(fileOf(dataDir), { force: true }));
  } catch (error) {
    console.error(error);
  }
}

/** Libraries that are not a part of the built core. */
const LIBRARIES = ["node-pty", "@anthropic-ai/claude-agent-sdk"];

/** Parts the core starts by a name without a hash. */
const PARTS = ["text-worker.js"];

/** The description of a library as the script finds it, with its version. */
async function libraryOf(script: string, name: string): Promise<string> {
  for (const folder of createRequire(script).resolve.paths(name) ?? []) {
    const text = await readFile(join(folder, name, "package.json"), "utf8").catch(() => null);
    if (text !== null) return text;
  }
  return "";
}

/**
 * Tells whether a running core was started from the same files: the core itself (the names of its parts have their
 * hashes in them), the scripts for the shells, the libraries and the runtime.
 */
export async function buildOf(script: string, scripts: string): Promise<string> {
  const entries = await readdir(scripts, { recursive: true, withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
  const contents = await Promise.all([script, ...files.sort()].map((file) => readFile(file)));
  const libraries = await Promise.all(LIBRARIES.map((name) => libraryOf(script, name)));
  const parts = await Promise.all(PARTS.map((name) => readFile(join(dirname(script), name), "utf8").catch(() => "")));
  const runtime = [process.version, process.versions.electron];
  const hash = createHash("sha256").update(JSON.stringify([...runtime, libraries, parts]));
  for (const content of contents) hash.update(`${content.length} `).update(content);
  return hash.digest("hex");
}
