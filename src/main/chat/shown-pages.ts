import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const END = ".html";

/**
 * The pages of agents that are open in tabs of their own. The conversation may be deleted meanwhile, or its agent does not
 * run, so their texts are kept here as long as there is a tab. The same page has the same name.
 */
export class ShownPages {
  /** One after another: a page that has just been kept is in no tab yet, and would be taken for a leftover. */
  private last: Promise<unknown> = Promise.resolve();

  constructor(private readonly folder: string) {}

  /** `use` gets the name and puts it into a tab. */
  keep<T>(html: string, use: (file: string) => T): Promise<T> {
    return this.inTurn(async () => {
      const file = createHash("sha256").update(html).digest("hex").slice(0, 40);
      await mkdir(this.folder, { recursive: true });
      const begun = join(this.folder, `${randomUUID()}.tmp`);
      await writeFile(begun, html);
      await rename(begun, join(this.folder, `${file}${END}`));
      return use(file);
    });
  }

  /** `null`: it is not there any more. */
  read(file: string): Promise<string | null> {
    return readFile(join(this.folder, `${file}${END}`), "utf8").catch(() => null);
  }

  /** Deletes what is in no tab. */
  tidy(used: () => string[]): Promise<void> {
    return this.inTurn(async () => {
      const names = await readdir(this.folder).catch(() => []);
      if (names.length === 0) return;
      const wanted = new Set(used().map((file) => `${file}${END}`));
      const left = names.filter((name) => !wanted.has(name));
      await Promise.all(left.map((name) => rm(join(this.folder, name), { force: true })));
    });
  }

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const done = this.last.then(work);
    this.last = done.catch(() => undefined);
    return done;
  }
}
