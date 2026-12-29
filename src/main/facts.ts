import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { AppFacts } from "@shared/api";
import { z } from "zod";

const Build = z.object({ commit: z.string(), changed: z.boolean() });

/** `folder` is that of the program: a package has its description there, a start from the sources has none. */
export async function factsOf(version: string, folder: string): Promise<Omit<AppFacts, "notes">> {
  try {
    const { commit, changed } = Build.parse(JSON.parse(await readFile(join(folder, "build.json"), "utf8")));
    return { version, commit: changed ? `${commit}+` : commit };
  } catch {
    return { version };
  }
}
