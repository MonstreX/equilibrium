import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** A larger picture is shown from its own file as long as that is there. */
export const LARGEST_COPY = 10_000_000;
/** All copies together. */
const LIMIT = 500_000_000;
/** So much stays when there is no more room, so that not every new picture has to look for some. */
const KEPT_SHARE = 0.8;

const DATA_URL = /^data:(image\/[\w.+-]+);base64,/;
/** Beside the pictures there are notes: under which name a picture was kept. */
const NOTE = ".json";

const hash = (data: string | Buffer) => createHash("sha256").update(data).digest("hex").slice(0, 40);

/** `file` is missing when the picture could not be read: the place in the row counts all the same. */
interface Note {
  file?: string;
  type?: string;
}

/**
 * The place of a picture among those that were named with the same words, such as "Done: ![chart](chart.png)". Some agents
 * number their messages anew after a restart, and then only this tells them apart. It is counted from the last one, as
 * of a long conversation only the end may be loaded.
 */
export interface Turn {
  words: string;
  fromEnd: number;
}

/** Copies of the pictures that chats have shown from files, by conversation: the files may change or go. */
export class Copies {
  /** Each waits for the one before: two that make room at once would count the same files. */
  private last: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly folder: string,
    private readonly limit = LIMIT,
  ) {}

  /** Keeps a picture under this name, unless there is one already. */
  keep(conversation: string, name: string, dataUrl: string): Promise<void> {
    return this.inTurn(async () => void (await this.write(this.folderOf(conversation), name, dataUrl)));
  }

  /** The same for a picture that has just been named: it is the last one with these words. `null`: it cannot be read. */
  keepLast(conversation: string, name: string, words: string, dataUrl: string | null): Promise<void> {
    return this.inTurn(async () => {
      const folder = this.folderOf(conversation);
      if (await this.noteOf<Note>(folder, name)) return;
      const note = (dataUrl && (await this.write(folder, name, dataUrl))) || {};
      if (!note.file) await this.putNote(folder, name, note);
      await this.putNote(folder, words, [...((await this.noteOf<Note[]>(folder, words)) ?? []), note]);
    });
  }

  /** From the present conversation to those before it. */
  async find(conversations: string[], name: string): Promise<string | null> {
    for (const conversation of conversations) {
      const found = await this.read(this.folderOf(conversation), name);
      if (found) return found;
    }
    return null;
  }

  async findTurn(conversations: string[], { words, fromEnd }: Turn): Promise<string | null> {
    let left = fromEnd;
    for (const folder of conversations.map((one) => this.folderOf(one))) {
      const row = (await this.noteOf<Note[]>(folder, words)) ?? [];
      const note = row.at(-1 - left);
      if (note) return this.load(folder, note);
      left -= row.length;
    }
    return null;
  }

  /** The conversation has been deleted. */
  async forget(conversation: string): Promise<void> {
    await this.inTurn(() => rm(this.folderOf(conversation), { recursive: true, force: true }));
  }

  private inTurn(work: () => Promise<void>): Promise<void> {
    const done = this.last.then(work);
    this.last = done.catch(() => undefined);
    return done;
  }

  /** Agents choose the numbers, so they do not become names of folders as they are. */
  private folderOf(conversation: string): string {
    return join(this.folder, hash(conversation));
  }

  private async noteOf<T extends Note | Note[]>(folder: string, name: string): Promise<T | undefined> {
    const text = await readFile(join(folder, `${hash(name)}${NOTE}`), "utf8").catch(() => undefined);
    try {
      return text === undefined ? undefined : JSON.parse(text);
    } catch {
      // Without its note a copy is missing, and can be kept anew.
      return undefined;
    }
  }

  private async putNote(folder: string, name: string, note: Note | Note[]): Promise<void> {
    await this.putWhole(folder, `${hash(name)}${NOTE}`, JSON.stringify(note));
  }

  /** Under its name only when it is whole. */
  private async putWhole(folder: string, name: string, data: string | Buffer): Promise<void> {
    await mkdir(folder, { recursive: true });
    const begun = join(folder, `${randomUUID()}.new`);
    await writeFile(begun, data);
    await rename(begun, join(folder, name));
  }

  /** `null` also for one that had to make room. */
  private async load(folder: string, { file, type }: Note): Promise<string | null> {
    if (!file) return null;
    const data = await readFile(join(folder, file), "base64").catch(() => null);
    return data === null ? null : `data:${type};base64,${data}`;
  }

  private async read(folder: string, name: string): Promise<string | null> {
    return this.load(folder, (await this.noteOf<Note>(folder, name)) ?? {});
  }

  /** `undefined`: it is no picture, or too large. */
  private async write(folder: string, name: string, dataUrl: string): Promise<Note | undefined> {
    if (await this.read(folder, name)) return undefined;
    const [start, type] = dataUrl.match(DATA_URL) ?? [];
    if (!start) return undefined;
    const data = Buffer.from(dataUrl.slice(start.length), "base64");
    if (data.length > LARGEST_COPY) return undefined;
    const file = hash(data);
    await this.putWhole(folder, file, data);
    await this.putNote(folder, name, { file, type });
    await this.makeRoom();
    return { file, type };
  }

  /** The oldest copies go first. */
  private async makeRoom(): Promise<void> {
    const all = await readdir(this.folder, { recursive: true, withFileTypes: true });
    const files = all.filter((entry) => entry.isFile() && !entry.name.endsWith(NOTE));
    const copies = await Promise.all(
      files.map(async (entry) => {
        const path = join(entry.parentPath, entry.name);
        const { size, mtimeMs } = await stat(path);
        return { path, size, mtimeMs };
      }),
    );
    let whole = copies.reduce((sum, { size }) => sum + size, 0);
    if (whole <= this.limit) return;
    for (const { path, size } of copies.sort((a, b) => a.mtimeMs - b.mtimeMs)) {
      if (whole <= this.limit * KEPT_SHARE) return;
      await unlink(path);
      whole -= size;
    }
  }
}
