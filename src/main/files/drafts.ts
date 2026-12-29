import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { FileDraft } from "@shared/api";
import { patiently } from "../patiently";

/**
 * Changed texts of files that are not saved yet, each in a file of its own: they may be long, and the state of the app
 * goes to the window again and again. `tabId` is the number of an open tab, never a name from outside.
 */
export class Drafts {
  constructor(private readonly folder: string) {}

  save(tabId: string, draft: FileDraft): void {
    mkdirSync(this.folder, { recursive: true });
    const file = this.file(tabId);
    const temporary = `${file}.tmp`;
    // A failure in the middle leaves the draft before it.
    writeFileSync(temporary, JSON.stringify(draft), { flush: true });
    patiently(() => renameSync(temporary, file));
  }

  read(tabId: string): FileDraft | null {
    try {
      const { text, version } = JSON.parse(readFileSync(this.file(tabId), "utf8")) as Partial<FileDraft>;
      return typeof text === "string" && typeof version === "string" ? { text, version } : null;
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (code === "ENOENT" || error instanceof SyntaxError) return null;
      throw error;
    }
  }

  remove(tabId: string): void {
    patiently(() => rmSync(this.file(tabId), { force: true }));
  }

  private file(tabId: string): string {
    return join(this.folder, `${tabId}.json`);
  }
}
