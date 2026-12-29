import { createContext } from "react";
import type { Around } from "../browser/links";

export interface LinkBase {
  /** Without a project no file can be opened. */
  projectId?: string;
  /** Short names in links count from here: a folder of the project, or an empty text for the project itself. */
  folder: string;
  /** Around everything that a link opens in the window. */
  around?: Around;
}

/** Where the files are that a formatted text links to. Without it only pages of the web can be opened. */
export const LinkedFiles = createContext<LinkBase | null>(null);

/** `https:`, but neither the drive `C:` nor the line in `a.md:12` */
const SCHEME = /^[a-z][a-z\d+-]+:(?!\d)/i;
/** `a.md#L12`, `a.md#part`, `a.md:12`, `a.md:12:5` */
const PLACE = /^(.+?)(?:#L(\d+).*|#.*|:(\d+)(?::\d+)?)?$/s;

function decoded(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    // A percent sign of the name itself.
    return path;
  }
}

/** The file a link leads to, or `null` if it leads to the web or to another place of the same text. */
export function fileLink(href: string, folder: string): { path: string; line?: number } | null {
  const address = href.replace(/^file:\/\/(?=\/)/i, "").replace(/^\/(?=[a-z]:)/i, "");
  if (!address || address.startsWith("#") || SCHEME.test(address)) return null;
  const [, name = "", mark, number] = address.match(PLACE) ?? [];
  const path = decoded(name);
  const isFull = /^([a-z]:)?[\\/]/i.test(path);
  const line = Number(mark ?? number);
  return { path: isFull || !folder ? path : `${folder}/${path}`, ...(line ? { line } : {}) };
}

/** The folder of a file, given by the same kind of path. */
export const folderOf = (path: string): string => path.slice(0, Math.max(0, path.search(/[\\/][^\\/]*$/)));
