import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import { ABOUT } from "../env/installation";

const Build = z.object({ version: z.string() });

/** The version of the build that this program belongs to, `null` if it is not a whole one. */
export async function versionIn(program: string): Promise<string | null> {
  try {
    return Build.parse(JSON.parse(await readFile(join(dirname(program), ABOUT), "utf8"))).version;
  } catch {
    return null;
  }
}
