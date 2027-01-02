import { createContext } from "react";
import type { Around } from "../browser/links";

export interface LinkBase {
  /** Without a project no file can be opened. */
  projectId?: string;
  /** Short names in links count from here: a folder of the project, or an empty text for the project itself. */
  folder: string;
  /** The chat this stands in, if it is open. A page of its agent can be opened in a tab from there. */
  chatId?: string;
  /** Around everything that a link opens in the window. */
  around?: Around;
}

/** Where the files are that a formatted text links to. Without it only pages of the web can be opened. */
export const LinkedFiles = createContext<LinkBase | null>(null);
