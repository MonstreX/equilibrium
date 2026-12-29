import { readFileSync } from "node:fs";
import { join } from "node:path";
import { knownLanguage, setLanguage } from "@shared/texts";

/**
 * Gives the process with the window the language of the last run. The core tells it as well, but only once it works, and
 * the user has to understand what is said about one that does not. The state itself belongs to the core.
 */
export function speakAsBefore(dataDir: string): void {
  for (const name of ["state.json", "state.previous.json"]) {
    try {
      const { settings } = JSON.parse(readFileSync(join(dataDir, name), "utf8"));
      setLanguage(knownLanguage(settings?.language));
      return;
    } catch {
      // The first start, or a damaged file: the core says so and takes the copy.
    }
  }
}
