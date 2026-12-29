import { rmSync, statSync } from "node:fs";
import { stat } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import type { SessionRef, TextMatch, TextProgress } from "@shared/api";
import { patternOf } from "@shared/sessions";
import type { EnvId, ProviderId } from "@shared/types";
import type { KeptSession } from "./agent";
import { bytesBefore, isPacked, type Lines, linesOf, type Said, type SaidText } from "./text-lines";

/** To be raised when the tables change or other texts are taken out of the files: the index is then built anew. */
const VERSION = 1;
/** So long the reading goes on before the window hears of it. */
const TURN_MS = 1000;
const TAIL = 64;
/** So many letters are written together: every time the index has to put its parts in order. */
const AT_ONCE = 500_000;
/** Shorter words are not in the index. */
const SHORTEST = 3;
/** What is shown around a word that was found. */
const [BEFORE, AFTER] = [60, 160];

const SCHEMA = `
  CREATE TABLE talks (
    id INTEGER PRIMARY KEY, env TEXT NOT NULL, provider TEXT NOT NULL, session TEXT NOT NULL, place TEXT NOT NULL,
    packed INTEGER NOT NULL, done INTEGER NOT NULL, tail BLOB, changed REAL,
    UNIQUE (env, provider, session, place)
  );
  CREATE TABLE said (id INTEGER PRIMARY KEY, talk INTEGER NOT NULL, at INTEGER, mine INTEGER NOT NULL, text TEXT NOT NULL);
  CREATE INDEX said_talk ON said (talk);
  CREATE VIRTUAL TABLE words USING fts5(text, content='said', content_rowid='id', tokenize='trigram');
  CREATE TRIGGER said_new AFTER INSERT ON said BEGIN
    INSERT INTO words (rowid, text) VALUES (new.id, new.text);
  END;
  CREATE TRIGGER said_gone AFTER DELETE ON said BEGIN
    INSERT INTO words (words, rowid, text) VALUES ('delete', old.id, old.text);
  END;
  CREATE TRIGGER talk_gone AFTER DELETE ON talks BEGIN
    DELETE FROM said WHERE talk = old.id;
  END;
  PRAGMA user_version = ${VERSION};
`;

interface Talk {
  id: number;
  env: EnvId;
  provider: ProviderId;
  session: string;
  place: string;
  packed: number;
  /** So far its file has been read, unpacked. */
  done: number;
  /** The last bytes before that place. */
  tail: Uint8Array | null;
  /** The time of the file that has been read to its end. */
  changed: number | null;
}

type Readable = KeptSession & Required<Pick<KeptSession, "file">>;

const keyOf = ({ env, provider, sessionId, place = "" }: SessionRef): string =>
  [env, provider, sessionId, place].join("\n");
const keyOfTalk = ({ env, provider, session, place }: Talk): string => [env, provider, session, place].join("\n");

/** Whether this is the conversation, or one of its copies if no place is named. */
const isOf = (ref: SessionRef, one: SessionRef): boolean =>
  keyOf(ref.place === undefined ? { ...ref, place: one.place } : ref) === keyOf(one);

function openDatabase(file: string): DatabaseSync {
  const db = new DatabaseSync(file);
  try {
    // Deleted texts are overwritten, not only forgotten. The same for the parts of words in FTS5 ('secure-delete')
    // would take a minute for a long conversation: SQLite drops those later, when it puts the index in order.
    db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA secure_delete = ON;");
    const { user_version } = db.prepare("PRAGMA user_version").get() as { user_version: number };
    if (user_version === 0) db.exec(`BEGIN; ${SCHEMA} COMMIT;`);
    else if (user_version !== VERSION) throw new Error("The index is of another version");
    db.function("holds", { deterministic: true }, (text, word) =>
      Number(String(text).toLowerCase().includes(String(word))),
    );
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

/** The numbers SQLite has for a damaged file, and for one that is no database. */
const DAMAGED = [11, 26];
const isOfDatabase = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === "ERR_SQLITE_ERROR";
const tellsDamage = (error: unknown): boolean => DAMAGED.includes(Number(Object(error).errcode) & 0xff);

/** A failure may also come from a full disk or a lock, and then the index is as good as before. */
function isDamaged(db: DatabaseSync): boolean {
  try {
    return Object(db.prepare("PRAGMA quick_check(1)").get()).quick_check !== "ok";
  } catch (error) {
    return tellsDamage(error);
  }
}

/** It has been deleted and has to be read anew. */
export class DamagedIndex extends Error {}

/** The longest of the words, for it tells the most, with what stands around it, in one line. */
function quoteOf(text: string, words: string[]): string {
  const line = text.replace(/\s+/g, " ").trim();
  const longestFirst = words.toSorted((a, b) => b.length - a.length);
  const places = longestFirst.map((word) => line.search(new RegExp(patternOf([word]), "iu")));
  const found = places.find((place) => place >= 0) ?? 0;
  const start = found > BEFORE ? line.indexOf(" ", found - BEFORE) + 1 : 0;
  const from = start > 0 && start <= found ? start : Math.max(0, found - BEFORE);
  const end = found + AFTER;
  return `${from > 0 ? "…" : ""}${line.slice(from, end)}${end < line.length ? "…" : ""}`;
}

/** What was said in the saved conversations, to be searched. It only repeats what is in their files. */
export class TextIndex {
  private db: DatabaseSync | undefined;
  /** Files that could not be read, with their times: they are not tried again in every turn. */
  private readonly failed = new Map<string, number>();
  /** Deleted by the user during this turn: their files are not missing. */
  private removed: SessionRef[] = [];

  constructor(private readonly file: string) {}

  /**
   * Reads for about a second what these conversations have that is not in the index, and tells how much is left. After a
   * stop everything that was read is kept. `isAnew`: files that could not be read before are tried again.
   */
  async read(sessions: KeptSession[], said: Said, signal: AbortSignal, isAnew = false): Promise<TextProgress> {
    if (isAnew) for (const one of sessions) this.failed.delete(keyOf(one));
    try {
      return await this.readTurn(sessions, said, signal);
    } catch (error) {
      if (!this.wasDamaged(error)) throw error;
      const total = totalOf(sessions);
      return { left: total, total };
    }
  }

  private async readTurn(sessions: KeptSession[], said: Said, signal: AbortSignal): Promise<TextProgress> {
    this.removed = [];
    const until = Date.now() + TURN_MS;
    const isOver = () => signal.aborted || Date.now() > until;
    for (const one of this.behind(sessions).map(({ session }) => session)) {
      if (isOver()) break;
      await this.readFile(one, said, signal, isOver).catch((error: Error) => {
        // What is wrong with the index is not the fault of this file, and the user has to know it.
        if (isOfDatabase(error)) throw error;
        console.error(error.message);
        this.failed.set(keyOf(one), one.file.changed);
      });
    }
    // The index was deleted meanwhile, and a question would only make a new one.
    if (signal.aborted && !this.db) return { left: 0, total: 0 };
    const left = this.behind(sessions).reduce((sum, { bytes }) => sum + bytes, 0);
    const missing = sessions.filter((one) => this.isFailed(one) && !this.removed.some((ref) => isOf(ref, one))).length;
    return { left, total: totalOf(sessions), missing: missing || undefined };
  }

  private isFailed(one: KeptSession): boolean {
    return one.file !== undefined && this.failed.get(keyOf(one)) === one.file.changed;
  }

  /** Whether the index is damaged. Then it is deleted: everything in it can be read again. */
  private wasDamaged(error: unknown): boolean {
    if (!isOfDatabase(error) || !this.db || !(tellsDamage(error) || isDamaged(this.db))) return false;
    console.error(`The index of texts is deleted: ${(error as Error).message}`);
    this.clear();
    return true;
  }

  /** The conversations with these words in one of their messages, with the newest such message. */
  find(query: string): TextMatch[] {
    try {
      return this.search(query.split(/\s+/).filter(Boolean));
    } catch (error) {
      throw this.wasDamaged(error) ? new DamagedIndex((error as Error).message) : error;
    }
  }

  /** The index does not care for the case; its own rules for that differ from those of JavaScript for some letters. */
  private search(words: string[]): TextMatch[] {
    const isLong = (word: string) => [...word].length >= SHORTEST;
    const long = words.filter(isLong);
    if (long.length === 0) return [];
    const short = words.filter((word) => !isLong(word));
    const found = this.open()
      .prepare(`
        SELECT env, provider, session, place, count(*) AS count, max(said.id) AS newest, at, mine, said.text AS text
        FROM words JOIN said ON said.id = words.rowid JOIN talks ON talks.id = said.talk
        WHERE words MATCH ? ${short.map(() => "AND holds(said.text, ?)").join(" ")}
        GROUP BY talks.id`)
      .all(
        long.map((word) => `"${word.replaceAll('"', '""')}"`).join(" AND "),
        ...short.map((word) => word.toLowerCase()),
      );
    return found.map((row) => {
      const { session, place, text, at, mine, ...rest } = row as unknown as Talk & SaidRow;
      const about = { env: rest.env, provider: rest.provider, sessionId: session, place: place || undefined };
      return { ...about, count: rest.count, quote: quoteOf(text, words), at: at ?? undefined, isMine: mine === 1 };
    });
  }

  /** Forgets a conversation, or only its copy in `place`. */
  remove(ref: SessionRef): void {
    this.removed.push(ref);
    this.forget(({ env, provider, session, place }) => isOf(ref, { env, provider, sessionId: session, place }));
  }

  /** Forgets all others of this agent in this system: their files are gone. */
  keep(env: EnvId, provider: ProviderId, sessions: SessionRef[]): void {
    const known = new Set(sessions.map(keyOf));
    this.forget((talk) => talk.env === env && talk.provider === provider && !known.has(keyOfTalk(talk)));
  }

  private forget(isGone: (talk: Talk) => boolean): void {
    if (this.size() === 0) return;
    const db = this.open();
    const gone = this.talks().filter(isGone);
    if (gone.length === 0) return;
    this.together(() => {
      for (const { id } of gone) db.prepare("DELETE FROM talks WHERE id = ?").run(id);
    });
    // The texts would stay readable in the file beside the index.
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  }

  private together(change: () => void): void {
    const db = this.open();
    db.exec("BEGIN");
    try {
      change();
      db.exec("COMMIT");
    } catch (error) {
      // SQLite may have taken it back itself.
      if (db.isTransaction) db.exec("ROLLBACK");
      throw error;
    }
  }

  /** Bytes on the disk. */
  size(): number {
    return this.files().reduce((sum, file) => sum + (statSync(file, { throwIfNoEntry: false })?.size ?? 0), 0);
  }

  /** Deletes the index. The next reading begins anew. */
  clear(): void {
    this.close();
    this.failed.clear();
    for (const file of this.files()) rmSync(file, { force: true });
  }

  close(): void {
    this.db?.close();
    this.db = undefined;
  }

  private files(): string[] {
    return [this.file, `${this.file}-wal`, `${this.file}-shm`];
  }

  private open(): DatabaseSync {
    if (this.db) return this.db;
    try {
      this.db = openDatabase(this.file);
    } catch (error) {
      // Damaged, or of another version of the app: everything in it can be read again.
      console.error((error as Error).message);
      this.clear();
      this.db = openDatabase(this.file);
    }
    return this.db;
  }

  private talks(): Talk[] {
    return this.open().prepare("SELECT * FROM talks").all() as unknown as Talk[];
  }

  /** The conversations that have something new, with the bytes that are left to read. */
  private behind(sessions: KeptSession[]): { session: Readable; bytes: number }[] {
    const talks = new Map(this.talks().map((talk) => [keyOfTalk(talk), talk]));
    return sessions.flatMap((session) => {
      const { file } = session;
      const talk = talks.get(keyOf(session));
      if (!file || (talk?.changed ?? 0) >= file.changed || this.isFailed(session)) return [];
      const done = talk && !talk.packed && !isPacked(file.path) ? talk.done : 0;
      return [{ session: { ...session, file }, bytes: Math.max(1, file.size - done) }];
    });
  }

  private async readFile(one: Readable, said: Said, signal: AbortSignal, isOver: () => boolean): Promise<void> {
    const { path, changed } = one.file;
    // Taken before the reading: what is written meanwhile makes the file newer.
    const stats = await stat(path);
    const start = await this.startOf(one, path, stats.size, signal);
    if (!start) return;
    const { id, done, tail } = start;
    // Another one after the index was deleted: there the number may belong to another conversation.
    const { db } = this;
    // A packed file can only be read from its beginning, so a part of it would be of no use.
    const canRest = !isPacked(path);
    let part: Part = { said: [], letters: 0, end: done, tail };
    for await (const lines of linesOf(path, done)) {
      if (this.db !== db || (signal.aborted && !canRest)) return;
      part = withLines(part, lines, said);
      const isEnough = canRest && isOver();
      if (part.letters < AT_ONCE && !isEnough) continue;
      // The conversation may have been deleted meanwhile.
      if (!this.add(id, part) || isEnough) return;
      part = { ...part, said: [], letters: 0 };
    }
    // Not older than the list says, or it would be asked for again and again.
    if (this.db === db) this.add(id, part, Math.max(stats.mtimeMs, changed));
  }

  /** Where the reading goes on, or nothing after a stop: the index may be deleted, and a question would make a new one. */
  private async startOf(one: KeptSession, path: string, size: number, signal: AbortSignal) {
    if (signal.aborted) return undefined;
    const known = this.talks().find((talk) => keyOfTalk(talk) === keyOf(one));
    const goesOn = known !== undefined && (await isContinued(known, path, size));
    if (signal.aborted) return undefined;
    return goesOn ? known : this.begin(one, isPacked(path));
  }

  /** From the beginning of the file. */
  private begin(
    { env, provider, sessionId, place = "" }: KeptSession,
    packed: boolean,
  ): Pick<Talk, "id" | "done" | "tail"> {
    const db = this.open();
    db.prepare("DELETE FROM talks WHERE env = ? AND provider = ? AND session = ? AND place = ?").run(
      ...([env, provider, sessionId, place] as const),
    );
    const { lastInsertRowid } = db
      .prepare("INSERT INTO talks (env, provider, session, place, packed, done) VALUES (?, ?, ?, ?, ?, 0)")
      .run(env, provider, sessionId, place, Number(packed));
    return { id: Number(lastInsertRowid), done: 0, tail: null };
  }

  /** Returns whether the conversation is still there. The place in the file is kept together with the texts. */
  private add(talk: number, { said, end, tail }: Part, changed: number | null = null): boolean {
    const db = this.open();
    let isThere = false;
    this.together(() => {
      const update = db.prepare("UPDATE talks SET done = ?, tail = ?, changed = ifnull(?, changed) WHERE id = ?");
      isThere = update.run(end, tail, changed, talk).changes === 1;
      const insert = db.prepare("INSERT INTO said (talk, at, mine, text) VALUES (?, ?, ?, ?)");
      if (isThere) for (const { text, at, isMine } of said) insert.run(talk, at ?? null, Number(isMine), text);
    });
    return isThere;
  }
}

const totalOf = (sessions: KeptSession[]): number => sessions.reduce((sum, { file }) => sum + (file?.size ?? 0), 0);

interface SaidRow {
  count: number;
  text: string;
  at: number | null;
  mine: number;
}

/** What was read of a file and is not in the index yet. */
interface Part {
  said: SaidText[];
  letters: number;
  end: number;
  tail: Uint8Array | null;
}

function withLines(part: Part, { lines, end }: Lines, saidIn: Said): Part {
  const said = lines.map((line) => saidIfKnown(line, saidIn)).filter((one) => one !== undefined);
  // The end of the file so far; a copy, or the whole piece would stay in the memory.
  const tail = Buffer.concat([...lines.slice(-1), Buffer.from("\n")]).subarray(-TAIL);
  const letters = said.reduce((sum, { text }) => sum + text.length, part.letters);
  return { said: [...part.said, ...said], letters, end, tail };
}

function saidIfKnown(line: Buffer, saidIn: Said): SaidText | undefined {
  try {
    return saidIn(line);
  } catch {
    // The agent was ended in the middle of the line, or it is of a kind nobody knows.
    return undefined;
  }
}

/** Whether the file still has what was read of it, and only more behind that. */
async function isContinued({ packed, done, tail }: Talk, path: string, size: number): Promise<boolean> {
  if (packed || isPacked(path) || !tail || size < done) return false;
  return (await bytesBefore(path, done, TAIL)).subarray(-tail.length).equals(tail);
}
