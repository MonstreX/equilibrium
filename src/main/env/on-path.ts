import { lstatSync } from "node:fs";
import { delimiter, join } from "node:path";

/** Also true for the program aliases of the Microsoft Store, which cannot be opened as files. */
export function exists(file: string): boolean {
  try {
    return lstatSync(file, { throwIfNoEntry: false }) !== undefined;
  } catch {
    // PATH may name anything, also places the user has no access to.
    return false;
  }
}

/** Files with this name in the folders of PATH. `where.exe` spoils letters outside its code page. */
export function findOnPath(name: string): string[] {
  const folders = (process.env.PATH ?? "").split(delimiter).map((folder) => folder.replaceAll('"', ""));
  return folders
    .filter(Boolean)
    .map((folder) => join(folder, name))
    .filter(exists);
}
