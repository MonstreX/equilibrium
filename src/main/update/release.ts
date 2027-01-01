import { t } from "@shared/texts";
import { isNewer, NEWS, NOTES_FILE, type Release, type ReleaseNotes } from "@shared/updates";
import { z } from "zod";

/** Asks the network; the app does it with the settings of the system for it. */
export type Ask = (url: string, options: { signal: AbortSignal }) => Promise<Response>;

const ANSWER_MS = 20_000;
/** More than any description of a release is long. */
const LONGEST_ANSWER = 2_000_000;

const version = z.string().regex(/^\d{1,6}\.\d{1,6}\.\d{1,6}$/);
const words = z.object({ en: z.string().max(1000), ru: z.string().max(1000) });

const Notes = z.object({
  version,
  date: z.iso.date(),
  title: words.optional(),
  // A later version may know more kinds than this one.
  sections: z.array(z.object({ kind: z.enum(NEWS).catch("new"), points: z.array(words).max(100) })).max(20),
});

const File = z.object({
  /** Which copies of the app take it, see `Placement.takes`. */
  for: z.string(),
  // It becomes the name of a file here, so it leads nowhere else.
  name: z.string().regex(/^\w[\w.-]{0,150}$/),
  size: z.number().int().positive(),
  unpacked: z.number().int().positive(),
  sha256: z.string().regex(/^[\da-f]{64}$/),
});

/** The file of a release: what is new, and what there is to download. */
const Published = Notes.extend({ files: z.array(File).max(50) });

/** As much of it as any later version of the app will write. */
const Told = z.object({ version });

/** A release that has been found is kept for the next start. */
export const Found: z.ZodType<Release> = z.object({
  version,
  page: z.url(),
  notes: Notes.nullable(),
  file: File.extend({ url: z.url() }).nullable(),
});

/** What is new in a version from the text of its file, `null` if it is not understood. */
export function notesFrom(text: string): ReleaseNotes | null {
  try {
    return Notes.parse(JSON.parse(text));
  } catch {
    return null;
  }
}

/** Only over a connection that proves who answers. The server of a test is the computer itself. */
export function checkedUrl(url: string, source: string): string {
  const { protocol, origin } = new URL(url);
  if (protocol !== "https:" && origin !== new URL(source).origin) throw new Error(t().update.unsafe(url));
  return url;
}

/** The text of the answer, `null` if there is no such thing. */
async function read(ask: Ask, url: string): Promise<string | null> {
  let answer: Response;
  let text: string;
  try {
    answer = await ask(url, { signal: AbortSignal.timeout(ANSWER_MS) });
    text = await answer.text();
  } catch (error) {
    throw new Error(t().update.noConnection((error as Error).message));
  }
  if (answer.status === 404) return null;
  if (!answer.ok || text.length > LONGEST_ANSWER) throw new Error(t().update.refused(answer.status));
  return text;
}

function parsed<T>(schema: z.ZodType<T>, text: string): T | null {
  try {
    return schema.parse(JSON.parse(text));
  } catch {
    return null;
  }
}

/**
 * The newest release, `null` if there is none or it is not newer than `current`. `takes` says which of its files this copy of
 * the app can use, `null` if none. `source`: the page with all releases; the files of each have their usual addresses below it.
 */
export async function newestRelease(
  ask: Ask,
  source: string,
  current: string,
  takes: string | null,
): Promise<Release | null> {
  const text = await read(ask, `${source}/latest/download/${NOTES_FILE}`);
  if (text === null) return null;
  const newest = parsed(Told, text)?.version;
  if (!newest) throw new Error(t().update.notUnderstood);
  if (!isNewer(newest, current)) return null;
  const release: Release = { version: newest, page: `${source}/tag/v${newest}`, notes: null, file: null };
  const published = parsed(Published, text);
  if (!published) return release;
  const { files, ...notes } = published;
  const file = files.find((one) => one.for === takes);
  return { ...release, notes, file: file ? { ...file, url: `${source}/download/v${newest}/${file.name}` } : null };
}
