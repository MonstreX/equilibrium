import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Shell, ShortcutDetails } from "electron";
import type { StartColors } from "./contract";

/** What `scripts/start.cs` reads: the colours of the back and of the text. */
const COLORS = "splash.txt";

const isSame = (one: string, two: string) => one.toLowerCase() === two.toLowerCase();

/** The small program beside the app that shows at once that it is starting (ADR-0018). Only the package has one. */
export function starterOf(program: string): string | undefined {
  const starter = program.replace(/\.exe$/i, "Start.exe");
  return starter !== program && existsSync(starter) ? starter : undefined;
}

let left = "";

/** Leaves the colours of the theme for the next start, if they have changed. */
export function leaveColors(dataDir: string, { background, text }: StartColors): void {
  const line = `${background} ${text}`;
  if (line === left) return;
  left = line;
  try {
    writeFileSync(join(dataDir, COLORS), line);
  } catch (error) {
    // The next start then has the colours of Windows.
    console.error(error);
  }
}

/** A shortcut that keeps its icon and everything else, or `undefined` if it starts something else. */
function led(shortcut: ShortcutDetails, program: string, starter: string): ShortcutDetails | undefined {
  if (!isSame(shortcut.target, program)) return undefined;
  const hasOwnIcon = Boolean(shortcut.icon) && !isSame(shortcut.icon ?? "", program);
  return { target: starter, ...(hasOwnIcon ? {} : { icon: starter, iconIndex: 0 }) };
}

/** What the folder has, or nothing: Windows may not know where it is, as with a desktop on a drive that is not connected. */
function shortcutsIn(place: () => string): string[] {
  try {
    const folder = place();
    const names = readdirSync(folder).filter((name) => /\.lnk$/i.test(name));
    return names.map((name) => join(folder, name));
  } catch {
    return [];
  }
}

/** Shortcuts from before there was the small program start the app itself. Those of other programs and copies stay as they are. */
export function leadShortcuts(
  places: (() => string)[],
  program: string,
  starter: string,
  { readShortcutLink, writeShortcutLink }: Pick<Shell, "readShortcutLink" | "writeShortcutLink">,
): void {
  for (const file of places.flatMap(shortcutsIn)) {
    try {
      const next = led(readShortcutLink(file), program, starter);
      if (next && !writeShortcutLink(file, "update", next)) console.error(`The shortcut cannot be changed: ${file}`);
    } catch {
      // Not every one leads to a file, and not every one may be read.
    }
  }
}
