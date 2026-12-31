import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { t } from "@shared/texts";
import { type Cpu, type Loaded, NODE } from "./boot";

/** A server that sends nothing for so long has given up. */
const SILENCE_MS = 60_000;

const isRight = (data: Buffer, cpu: Cpu) => createHash("sha256").update(data).digest("hex") === NODE.sums[cpu];

interface Loading {
  file: Promise<string>;
  listeners: Set<Loaded>;
  /** What was told last, for whoever comes later. */
  last?: Parameters<Loaded>;
}

/** Node.js for the machines, loaded once from nodejs.org. A file with another checksum is never used. */
export class NodeFiles {
  private readonly loading = new Map<Cpu, Loading>();

  constructor(
    private readonly folder: string,
    private readonly load: (url: string, signal: AbortSignal) => Promise<Response>,
    private readonly silence = SILENCE_MS,
  ) {}

  /** The path of the archive. Two machines at once wait for the same download. */
  get(cpu: Cpu, loaded: Loaded = () => undefined): Promise<string> {
    let one = this.loading.get(cpu);
    if (!one) {
      const listeners = new Set<Loaded>();
      const tell: Loaded = (...how) => {
        // Nothing is told before this function has ended.
        Object.assign(this.loading.get(cpu) ?? {}, { last: how });
        for (const listener of listeners) listener(...how);
      };
      one = { file: this.find(cpu, tell).finally(() => this.loading.delete(cpu)), listeners };
      this.loading.set(cpu, one);
    }
    one.listeners.add(loaded);
    if (one.last) loaded(...one.last);
    return one.file;
  }

  private async find(cpu: Cpu, loaded: Loaded): Promise<string> {
    const name = `node-${NODE.version}-linux-${cpu}.tar.gz`;
    const file = join(this.folder, name);
    const old = await readFile(file).catch(() => null);
    if (old && isRight(old, cpu)) return file;
    const url = `https://nodejs.org/dist/${NODE.version}/${name}`;
    loaded(0);
    const data = await this.fetch(url, loaded);
    if (!isRight(data, cpu)) throw new Error(t().machines.wrongNode(url));
    await mkdir(this.folder, { recursive: true });
    await writeFile(`${file}.new`, data);
    await rename(`${file}.new`, file);
    // Those of older versions of the app.
    const others = (await readdir(this.folder)).filter((one) => !one.includes(NODE.version));
    await Promise.all(others.map((one) => rm(join(this.folder, one), { force: true })));
    return file;
  }

  /** Fails if nothing comes for a while: whoever tries again must not wait for the same dead download. */
  private async fetch(url: string, loaded: Loaded): Promise<Buffer> {
    const silent = new AbortController();
    const giveUp = () => silent.abort();
    let timer = setTimeout(giveUp, this.silence);
    const parts: Uint8Array[] = [];
    try {
      const answer = await this.load(url, silent.signal);
      if (!answer.ok || !answer.body) throw new Error(`${answer.status} ${answer.statusText}`);
      const all = Number(answer.headers.get("content-length")) || undefined;
      let done = 0;
      for await (const part of answer.body as unknown as AsyncIterable<Uint8Array>) {
        clearTimeout(timer);
        timer = setTimeout(giveUp, this.silence);
        parts.push(part);
        done += part.length;
        loaded(done, all);
      }
      return Buffer.concat(parts);
    } catch (error) {
      const reason = silent.signal.aborted ? t().update.silent : (error as Error).message;
      throw new Error(t().machines.noNode(url, reason));
    } finally {
      clearTimeout(timer);
    }
  }
}
