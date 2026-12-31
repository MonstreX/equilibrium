import type { SessionRef, TextMatch, TextProgress } from "@shared/api";
import { isServer } from "@shared/env";
import { patternOf } from "@shared/sessions";
import type { EnvId, Project, ProviderId } from "@shared/types";
import { useEffect, useState } from "react";
import { envOfServer, useOnlineServers } from "./machines";
import { bridge, settingsNow, showError, useSettings } from "./state";

/** How much of what was said can be searched already. */
export interface TextState {
  /** Bytes of the files, all and those that are not read yet. */
  total: number;
  left: number;
  state: "reading" | "paused" | "done";
  /** Some could not be read: a failure, or their system has ended. */
  isPartial: boolean;
  /** Grows with every answer of the core: there may be new texts. */
  turn: number;
}

interface Source {
  env: EnvId;
  provider: ProviderId;
}
interface Waiting extends Source {
  /** The first turn after its list was read. */
  isNew: boolean;
}
interface Known extends TextProgress {
  /** Nobody could read the rest. */
  isCut: boolean;
}

/** A turn that takes longer is shown while it goes on. Most of the time there is nothing new, and nothing should flash. */
const SLOW_MS = 300;

/** Has the cores read what was said in the conversations of the list. Each reads one part after the other, and no computer waits for another. */
export class TextReader {
  private queue: Waiting[] = [];
  private readonly known = new Map<string, Known>();
  private isPaused = false;
  private isOver = false;
  private readonly busy = new Set<string>();
  /** How many turns take long. */
  private slow = 0;
  private turn = 0;

  constructor(
    private readonly project: Pick<Project, "id"> | undefined,
    private readonly onChange: (state: TextState) => void,
  ) {}

  /** The list of these conversations has just been read. */
  add({ env, provider }: Source): void {
    if (!settingsNow().searchTexts) return;
    const others = this.queue.filter((one) => one.env !== env || one.provider !== provider);
    this.queue = [...others, { env, provider, isNew: true }];
    if (this.isPaused) this.tell();
    void this.run(indexOf(env));
  }

  /** The user does not want this system any more. */
  drop(env: EnvId): void {
    this.queue = this.queue.filter((one) => one.env !== env);
    for (const name of this.known.keys()) if (name.startsWith(`${env} `)) this.known.delete(name);
    this.tell();
  }

  pause(): void {
    this.isPaused = true;
    this.tell();
  }

  goOn(): void {
    this.isPaused = false;
    this.tell();
    for (const computer of new Set(this.queue.map(({ env }) => indexOf(env)))) void this.run(computer);
  }

  close(): void {
    this.isOver = true;
  }

  private tell(): void {
    const all = [...this.known.values()];
    const sum = (what: "left" | "total") => all.reduce((bytes, one) => bytes + one[what], 0);
    const [total, left] = [sum("total"), sum("left")];
    const isPartial = all.some(({ isCut, missing }) => isCut || missing);
    if (!this.isOver) this.onChange({ total, left, state: this.stateWith(left), isPartial, turn: this.turn });
  }

  private stateWith(left: number): TextState["state"] {
    if (this.queue.length === 0) return "done";
    if (this.isPaused) return "paused";
    return left > 0 || this.slow > 0 ? "reading" : "done";
  }

  private async run(computer: string): Promise<void> {
    if (this.busy.has(computer)) return;
    this.busy.add(computer);
    const next = () => this.queue.find(({ env }) => indexOf(env) === computer);
    for (let one = next(); one && !this.isPaused && !this.isOver; one = next()) await this.read(one);
    this.busy.delete(computer);
  }

  /** One turn of the core. */
  private async read(source: Waiting): Promise<void> {
    const { env, provider, isNew } = source;
    source.isNew = false;
    let isSlow = false;
    const slow = window.setTimeout(() => {
      isSlow = true;
      this.slow++;
      this.tell();
    }, SLOW_MS);
    const where = this.project ? { projectId: this.project.id } : { env };
    const progress = await bridge.invoke("readTexts", where, provider, isNew).catch((error: Error): undefined => {
      if (!this.isOver) showError(error);
    });
    window.clearTimeout(slow);
    if (isSlow) this.slow--;
    // Meanwhile the user may have turned away from it, or its list was read anew.
    if (this.queue.includes(source)) this.take(source, progress);
    this.tell();
  }

  private take(source: Waiting, progress: TextProgress | undefined): void {
    const { env, provider } = source;
    const name = `${env} ${provider}`;
    const isCut = !progress || progress.isStopped === true;
    // The last thing that is known stays, for some of it may be missing.
    this.known.set(name, { ...(isCut ? (this.known.get(name) ?? { left: 0, total: 0 }) : progress), isCut });
    this.turn++;
    if (isCut || progress.left === 0) this.queue = this.queue.filter((one) => one !== source);
  }
}

/** Shorter words are not in the index. */
const SHORTEST = 3;
/** So long the user may think about the next letter. */
const WAIT_MS = 150;

const keyOf = ({ env, provider, sessionId, place }: SessionRef) => `${env} ${provider} ${sessionId} ${place}`;

/** What this computer or one of the servers has found last. */
interface Matches {
  query: string;
  of: Map<string, TextMatch>;
}
/** The server a conversation is on; those of this computer have one index. */
const indexOf = (env: EnvId | undefined): string => (env && isServer(env) ? env : "");

/** Finds the conversations in which the words were said, again after every `turn` of the reading. */
export function useTextMatches(query: string, turn: number): (session: SessionRef) => TextMatch | undefined {
  const { searchTexts } = useSettings();
  const [found, setFound] = useState<Record<string, Matches>>({});
  const servers = useOnlineServers().map(({ id }) => envOfServer(id));
  const isAsked = searchTexts && query.split(/\s+/).some((word) => [...word].length >= SHORTEST);
  // One value for both: the effect begins again with every turn, though it does not use its number.
  const asked = isAsked ? JSON.stringify({ query, turn, servers }) : "";
  useEffect(() => {
    if (!asked) return;
    const { query, servers } = JSON.parse(asked) as { query: string; servers: EnvId[] };
    let isCurrent = true;
    const timer = window.setTimeout(() => {
      const take = (server: EnvId | undefined, matches: TextMatch[]) => {
        if (!isCurrent) return;
        const of = new Map(matches.map((one) => [keyOf(one), one]));
        setFound((before) => ({ ...before, [indexOf(server)]: { query, of } }));
      };
      bridge.invoke("findTexts", query).then((matches) => take(undefined, matches), showError);
      // Nobody waits for the slowest. One that fails has lost its connection, and its line in the list says so.
      for (const server of servers) {
        bridge.invoke("findTexts", query, server).then(
          (matches) => take(server, matches),
          () => undefined,
        );
      }
    }, WAIT_MS);
    return () => {
      isCurrent = false;
      window.clearTimeout(timer);
    };
  }, [asked]);
  // Until the answer is there, that to the word before its last letter stays, or the list would flicker.
  return (session) => {
    const matches = found[indexOf(session.env)];
    const isNear = matches && (query.startsWith(matches.query) || matches.query.startsWith(query));
    return isAsked && isNear ? matches.of.get(keyOf(session)) : undefined;
  };
}

/** The text in pieces: those that are one of the words, whatever their case, and those between them. */
export function piecesOf(text: string, query: string): { from: number; text: string; isFound: boolean }[] {
  const words = query.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [{ from: 0, text, isFound: false }];
  let from = 0;
  return text.split(new RegExp(`(${patternOf(words)})`, "giu")).flatMap((piece, index) => {
    const one = { from, text: piece, isFound: index % 2 === 1 };
    from += piece.length;
    return piece ? [one] : [];
  });
}
