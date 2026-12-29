import { readFileSync, renameSync, writeFileSync } from "node:fs";
import type { SavedSession, SessionRef } from "@shared/api";
import { changed, type SessionChange } from "@shared/sessions";
import type { EnvId, ProviderId } from "@shared/types";
import { spelled } from "../env/paths";
import type { KeptSession, SessionKeeper } from "./agent";

/** To be raised when something else is read out of the files: older snapshots are then of no use. */
const VERSION = 2;

interface Owner {
  env: EnvId;
  provider: ProviderId;
}

interface KeptList extends Owner {
  /** When all of them were read; missing if that was never done to the end. */
  at?: number;
  sessions: KeptSession[];
  /** Files without a conversation, with what tells whether they have changed. */
  empty?: Record<string, string>;
}

/** A project whose conversations are looked for, with the folder Claude Code keeps them in. */
interface Within {
  path?: string;
  place?: string;
}

/** Copies in several folders have the same number. */
const keyOf = ({ sessionId, place = "" }: Pick<SessionRef, "sessionId" | "place">): string => `${sessionId} ${place}`;

const isWithin =
  ({ path, place }: Within) =>
  (one: KeptSession): boolean =>
    one.place === undefined
      ? path !== undefined && spelled(one.env, one.folder) === spelled(one.env, path)
      : one.place === place;

/**
 * The lists of saved conversations as they were read last. They are only for showing: whoever changes or opens a
 * conversation looks at its file.
 */
export class Listed {
  private lists: KeptList[] | undefined;
  /** The searches that go on. They may have read a file before the user has changed its conversation. */
  private readonly searches = new Set<Owner & { changes: SessionChange[] }>();

  constructor(private readonly file: string) {}

  all(): KeptList[] {
    this.lists ??= this.load();
    return this.lists;
  }

  /**
   * Reads the list again, or with `path` only what belongs to a project; what has not changed is taken from the last
   * one. After a stop it has only a part.
   */
  async read(
    { env, provider, path, place }: Owner & Within,
    keeper: Pick<SessionKeeper, "list">,
    signal: AbortSignal,
  ): Promise<{ sessions: KeptSession[]; isWhole: boolean }> {
    const before = this.find({ env, provider });
    const known = new Map(before?.sessions.map((one) => [keyOf(one), one]));
    const empty: Record<string, string> = {};
    const search = { env, provider, changes: [] as SessionChange[] };
    this.searches.add(search);
    try {
      const found = await keeper.list(env, path, {
        signal,
        known: (sessionId, place) => known.get(keyOf({ sessionId, place })),
        wasEmpty: (file, state) => before?.empty?.[file] === state,
        foundEmpty: (file, state) => {
          empty[file] = state;
        },
      });
      const sessions = search.changes.reduce(changed, found);
      const isWhole = !signal.aborted;
      if (isWhole && path === undefined) this.keep({ env, provider, at: Date.now(), sessions, empty });
      else this.add({ env, provider, sessions, empty }, isWhole ? { path, place } : {});
      return { sessions, isWhole };
    } finally {
      this.searches.delete(search);
    }
  }

  /** A change of a conversation and its copies; `null` takes only this copy away. */
  change(ref: SessionRef, patch: Partial<SavedSession> | null): void {
    const isMeant = ({ env, provider }: Owner) => env === ref.env && provider === ref.provider;
    for (const search of this.searches) if (isMeant(search)) search.changes.push({ ref, patch });
    const list = this.all().find(isMeant);
    if (list) this.keep({ ...list, sessions: changed(list.sessions, { ref, patch }) });
  }

  /** What is known of an agent in a system, or with `path` of a project. */
  of({ env, provider, ...where }: Owner & Within): KeptSession[] {
    const sessions = this.find({ env, provider })?.sessions ?? [];
    return where.path === undefined ? sessions : sessions.filter(isWithin(where));
  }

  private find(owner: Owner): KeptList | undefined {
    return this.all().find(({ env, provider }) => env === owner.env && provider === owner.provider);
  }

  /** A part of the list replaces what was known of these files, and all that was known of a project. */
  private add(part: KeptList, replaced: Within): void {
    const now = this.find(part);
    const isReplaced = isWithin(replaced);
    const others = (now?.sessions ?? []).filter((one) => !isReplaced(one));
    const all = new Map([...others, ...part.sessions].map((one) => [keyOf(one), one]));
    this.keep({ ...part, at: now?.at, sessions: [...all.values()], empty: { ...now?.empty, ...part.empty } });
  }

  private keep(list: KeptList): void {
    const others = this.all().filter(({ env, provider }) => env !== list.env || provider !== list.provider);
    this.lists = [...others, list];
    const temporary = `${this.file}.tmp`;
    try {
      writeFileSync(temporary, JSON.stringify({ version: VERSION, lists: this.lists }));
      renameSync(temporary, this.file);
    } catch (error) {
      // Without the file the next start of the app only reads everything again.
      console.error((error as Error).message);
    }
  }

  private load(): KeptList[] {
    try {
      const { version, lists } = JSON.parse(readFileSync(this.file, "utf8"));
      return version === VERSION && Array.isArray(lists) ? lists : [];
    } catch {
      // There is none yet, or it is damaged.
      return [];
    }
  }
}
