import { t } from "@shared/texts";

const LARGEST = 30_000_000;
const PATIENCE_MS = 30_000;

type Fetch = (url: string, options: RequestInit) => Promise<Response>;

/** Reads only as much as a picture may have, whatever the server says about its size; `undefined` if it is more. */
async function dataOf({ body }: Response): Promise<Buffer | undefined> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of body ?? []) {
    size += part.length;
    if (size > LARGEST) return undefined;
    parts.push(part);
  }
  return Buffer.concat(parts);
}

/** A picture of the web as a data URL: the window itself may not ask the network for anything. */
export async function loadPicture(url: string, fetch: Fetch): Promise<string> {
  const answer = await fetch(url, { credentials: "omit", signal: AbortSignal.timeout(PATIENCE_MS) }).catch(() => null);
  const type = answer?.headers.get("content-type")?.match(/^image\/[\w.+-]+/i)?.[0];
  // The connection can also break in the middle.
  const data = answer?.ok && type ? await dataOf(answer).catch(() => null) : null;
  if (data === undefined) throw new Error(t().chat.pictures.tooLarge);
  if (!data || !type) throw new Error(t().chat.pictures.notLoaded);
  return `data:${type.toLowerCase()};base64,${data.toString("base64")}`;
}
