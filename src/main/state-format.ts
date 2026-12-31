import { readFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * Stands in the state and goes up when an earlier version of the app would lose or misread something in it. A server may be
 * used from two computers with different versions, and the older one must not spoil what the newer one has written.
 */
export const STATE_FORMAT = 1;

/** Whether a newer version of the app has written the state in this folder. What cannot be read is a matter of `Store`. */
export async function isFromNewer(dataDir: string): Promise<boolean> {
  try {
    const { format } = JSON.parse(await readFile(join(dataDir, "state.json"), "utf8"));
    return typeof format === "number" && format > STATE_FORMAT;
  } catch {
    return false;
  }
}
