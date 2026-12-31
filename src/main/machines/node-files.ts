import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { t } from "@shared/texts";
import { type Cpu, NODE } from "./boot";

const isRight = (data: Buffer, cpu: Cpu) => createHash("sha256").update(data).digest("hex") === NODE.sums[cpu];

/** Node.js for the machines, loaded once from nodejs.org. A file with another checksum is never used. */
export class NodeFiles {
  private readonly loading = new Map<Cpu, Promise<string>>();

  constructor(
    private readonly folder: string,
    private readonly load: (url: string) => Promise<Response>,
  ) {}

  /** The path of the archive. Two machines at once wait for the same download. */
  get(cpu: Cpu): Promise<string> {
    let file = this.loading.get(cpu);
    if (!file) {
      file = this.find(cpu).finally(() => this.loading.delete(cpu));
      this.loading.set(cpu, file);
    }
    return file;
  }

  private async find(cpu: Cpu): Promise<string> {
    const name = `node-${NODE.version}-linux-${cpu}.tar.gz`;
    const file = join(this.folder, name);
    const old = await readFile(file).catch(() => null);
    if (old && isRight(old, cpu)) return file;
    const url = `https://nodejs.org/dist/${NODE.version}/${name}`;
    const data = await this.fetch(url);
    if (!isRight(data, cpu)) throw new Error(t().machines.wrongNode(url));
    await mkdir(this.folder, { recursive: true });
    await writeFile(`${file}.new`, data);
    await rename(`${file}.new`, file);
    // Those of older versions of the app.
    const others = (await readdir(this.folder)).filter((one) => !one.includes(NODE.version));
    await Promise.all(others.map((one) => rm(join(this.folder, one), { force: true })));
    return file;
  }

  private async fetch(url: string): Promise<Buffer> {
    try {
      const answer = await this.load(url);
      if (!answer.ok) throw new Error(`${answer.status} ${answer.statusText}`);
      return Buffer.from(await answer.arrayBuffer());
    } catch (error) {
      throw new Error(t().machines.noNode(url, (error as Error).message));
    }
  }
}
