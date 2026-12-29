import { createHash } from "node:crypto";
import { renameSync } from "node:fs";
import { open, rm } from "node:fs/promises";
import { t } from "@shared/texts";
import type { ReleaseFile } from "@shared/updates";
import { patiently } from "../patiently";
import type { Ask } from "./release";

/** A server that sends nothing for so long has given up. */
const SILENCE_MS = 60_000;

interface Watched {
  /** Ends the download: the user does not want it any more. */
  signal: AbortSignal;
  /** The part that is there, from 0 to 1. */
  progress(loaded: number): void;
}

/** The server has answered, but not with the file. */
class Refusal extends Error {}

/** The pieces of the answer. Fails if none comes for a while. */
async function* piecesOf(ask: Ask, url: string, signal: AbortSignal, silence: number): AsyncGenerator<Uint8Array> {
  const silent = new AbortController();
  let timer = setTimeout(() => silent.abort(), silence);
  try {
    const answer = await ask(url, { signal: AbortSignal.any([signal, silent.signal]) });
    if (!answer.ok || !answer.body) throw new Refusal(t().update.refused(answer.status));
    for await (const piece of answer.body as unknown as AsyncIterable<Uint8Array>) {
      clearTimeout(timer);
      timer = setTimeout(() => silent.abort(), silence);
      yield piece;
    }
  } catch (error) {
    if (signal.aborted || error instanceof Refusal) throw error;
    const reason = silent.signal.aborted ? t().update.silent : (error as Error).message;
    throw new Error(t().update.noConnection(reason));
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Downloads a file of a release to `to`. It gets this name only when it has the right size and sum; what is left of a
 * download that has failed is removed.
 */
export async function download(
  ask: Ask,
  file: ReleaseFile,
  to: string,
  { signal, progress }: Watched,
  silence = SILENCE_MS,
): Promise<void> {
  const part = `${to}.part`;
  const out = await open(part, "w");
  try {
    const sum = createHash("sha256");
    let size = 0;
    for await (const piece of piecesOf(ask, file.url, signal, silence)) {
      size += piece.length;
      if (size > file.size) break;
      sum.update(piece);
      await out.writeFile(piece);
      progress(size / file.size);
    }
    signal.throwIfAborted();
    if (size !== file.size || sum.digest("hex") !== file.sha256) throw new Error(t().update.damaged);
    await out.close();
    patiently(() => renameSync(part, to));
  } catch (error) {
    await out.close().catch(() => undefined);
    // The user has to learn the first reason; the next start removes what is left.
    await rm(part, { force: true, maxRetries: 5 }).catch(console.error);
    throw error;
  }
}
