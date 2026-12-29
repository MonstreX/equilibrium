import type { IBufferLine, IBufferRange, ILink, Terminal } from "@xterm/xterm";
import { openFile } from "../files/store";
import { bridge, showError, useView } from "../state";

export interface FileName {
  path: string;
  line?: number;
  /** Place in the text, the end is not included. */
  start: number;
  end: number;
}

const MAX_NAMES = 100;
const MAX_LENGTH = 400;
/** Text on each side of a row that is searched too: a name with its number may begin or end there. */
const REACH = MAX_LENGTH + 100;

/** `a.ts:12`, `a.ts:12:5`, `a.ts:12-15`, `a.ts(12,5)` */
const NUMBERED = /^(.+?)(?::(\d+)(?:-\d+)?(?::\d+(?:-\d+)?)?|\((\d+)(?:,\d+)?\))?$/;
/** The address of a file, as Node prints it for modules. */
const FILE_ADDRESS = /^file:\/\/(?=\/)/;
/** `a.ts:12:` or `a.ts:12:5:` with the found line right behind it, as `grep -n` prints it. */
const FOUND = /^.+?:\d+(?::\d+)?(?=:.)/;
/** Text between quotes or brackets with a space in it: a name with spaces cannot be found by words. */
const SPACED = [
  /"([^"]* [^"]*)"/g,
  /'([^']* [^']*)'/g,
  /`([^`]* [^`]*)`/g,
  /\(([^()]* [^()]*)\)/g,
  /\[([^[\]]* [^[\]]*)\]/g,
];
/** A word of a line; the marks that do not belong to names divide them too. */
const WORDS = /[^\s"'`<>|*?]+/g;
/** `File "a.py", line 12` */
const LINE_BEHIND = /^["'], line (\d+)/;
/** Names without a dot that need no number of a line to be taken for files, such as `Makefile` and `LICENSE`. */
const PLAIN = /^([A-Z]\w*file|[A-Z]{4,})$/;

/** The word without the marks around it. Brackets may be a part of the name, as in `app/[id]/page.tsx`. */
function strip(word: string, start: number): { word: string; start: number } {
  const text = word.replace(/[.:,;]+$/, "");
  const pair = /^\(.*\)$|^\[.*\]$|^\{.*\}$/.test(text);
  // In `(a)/(b)` the first and the last bracket are no pair.
  const isOuter = pair && !/^[^)\]}]*[)\]}].*[([{]/.test(text.slice(1, -1));
  return isOuter ? strip(text.slice(1, -1), start + 1) : { word: text, start };
}

/** Addresses of the web are no names of files; the add-on for links opens them. */
const isAddress = (word: string) => /(?<!\bfile):\/\//.test(word);

function pathOf(name: string): string {
  if (!FILE_ADDRESS.test(name)) return name;
  const path = name.replace(FILE_ADDRESS, "").replace(/^\/(?=[a-z]:)/i, "");
  try {
    return decodeURIComponent(path);
  } catch {
    // A percent sign of the name itself.
    return path;
  }
}

function nameOf(word: string, start: number, behind: string): FileName | undefined {
  const [, name = "", colon, bracket] = word.match(NUMBERED) ?? [];
  const path = pathOf(name);
  if (!path || path.length > MAX_LENGTH) return undefined;
  const number = colon ?? bracket ?? behind.match(/^\((\d+)[,)]/)?.[1] ?? behind.match(LINE_BEHIND)?.[1];
  const named = /[\\/.]/.test(path) || PLAIN.test(path) || (number && /\p{L}/u.test(path));
  if (!named) return undefined;
  return { path, start, end: start + word.length, ...(number ? { line: Number(number) } : {}) };
}

/**
 * Places where the folder of the project is named, with the rest of the word behind it. Programs write a folder of
 * Windows with any slashes, Git Bash as `/e/...` and WSL as `/mnt/e/...`.
 */
function pathsInside(text: string, folder: string): { word: string; index: number }[] {
  if (!folder.includes(" ")) return [];
  const [, windows, wsl, inside] = folder.match(/^(?:([a-z]):[\\/]|\/mnt\/([a-z])\/)(.*)$/i) ?? [];
  const drive = windows ?? wsl;
  const names = (inside ?? folder).replace(/[\\/]+$/, "").split(/[\\/]/);
  const place = names.map((name) => name.replace(/[.*+?^${}()|[\]]/g, "\\$&")).join("[\\\\/]");
  const start = drive ? `(?<![\\w.-])(?:${drive}:[\\\\/]|/(?:mnt/)?${drive}/)` : "";
  // Only Windows does not care about the case of letters.
  const flags = drive || folder.startsWith("\\\\") ? "gi" : "g";
  const found = text.matchAll(new RegExp(`${start}${place}[\\\\/][^\\s"'\`<>|*?]+`, flags));
  return [...found].map(({ 0: word, index }) => ({ word, index }));
}

/**
 * Parts of a line that may be names of files, longer ones before their parts; whether they are is asked later. A full
 * name may have spaces in it if they are in `folder`, the folder of the project. Only names that have a part between
 * `from` and `to` are of interest.
 */
export function fileNames(text: string, folder = "", from = 0, to = text.length): FileName[] {
  const names = new Map<string, FileName>();
  const add = (found: string, at: number) => {
    if (at >= to || at + found.length <= from || names.size >= MAX_NAMES) return;
    const { word, start } = strip(found, at);
    const name = nameOf(word, start, text.slice(start + word.length));
    if (name && name.start < to && name.end > from) {
      const key = `${name.start} ${name.path}`;
      if (!names.has(key)) names.set(key, name);
    }
    const place = word.match(FOUND)?.[0];
    if (place) add(place, start);
  };
  for (const { word, index } of pathsInside(text, folder)) add(word, index);
  for (const marks of SPACED) {
    for (const { 1: inside, index } of text.matchAll(marks)) if (!isAddress(inside)) add(inside, index + 1);
  }
  for (const { 0: word, index } of text.matchAll(WORDS)) {
    if (isAddress(word)) continue;
    add(word, index);
    for (const part of word.matchAll(/[^()[\]{},;]+/g)) add(part[0], index + part.index);
  }
  return [...names.values()];
}

export interface RowText {
  text: string;
  /** Place of every character on the screen. */
  places: { x: number; y: number }[];
  /** The characters of the row itself. */
  from: number;
  to: number;
}

/** Adds the characters of one row. */
function readCells(line: IBufferLine | undefined, y: number, places: RowText["places"]): string {
  let text = "";
  for (let x = 0; line && x < line.length; x++) {
    const cell = line.getCell(x);
    // The second half of a wide character has no width of its own.
    if (!cell || cell.getWidth() === 0) continue;
    const chars = cell.getChars() || " ";
    text += chars;
    for (let index = 0; index < chars.length; index++) places.push({ x: x + 1, y: y + 1 });
  }
  return text;
}

/** Text of a row with the nearest of the rows its line was wrapped into: one line may fill the whole buffer. */
export function readRow(terminal: Terminal, row: number): RowText {
  const buffer = terminal.buffer.active;
  const reach = Math.ceil(REACH / terminal.cols);
  let first = row;
  while (first > Math.max(0, row - reach) && buffer.getLine(first)?.isWrapped) first--;
  let text = "";
  let from = 0;
  let to = 0;
  const places: { x: number; y: number }[] = [];
  for (let y = first; y === first || (y <= row + reach && buffer.getLine(y)?.isWrapped); y++) {
    if (y === row) from = text.length;
    text += readCells(buffer.getLine(y), y, places);
    if (y === row) to = text.length;
  }
  return { text, places, from, to };
}

/** The existing files among the names. A part of a name that is a file itself is no link of its own. */
export function linkedFiles(names: FileName[], found: (string | null)[]): (FileName & { file: string })[] {
  const files = names.flatMap((name, index) => {
    const file = found[index];
    return file === null ? [] : [{ ...name, file }];
  });
  return files.filter(
    ({ start, end }) =>
      !files.some((other) => other.start <= start && other.end >= end && other.end - other.start > end - start),
  );
}

/** Makes the names of existing files in the output open those files. */
export function linkFiles(terminal: Terminal, tabId: string, projectId: string): void {
  terminal.registerLinkProvider({
    provideLinks(row, answer) {
      const { text, places, from, to } = readRow(terminal, row - 1);
      const folder = useView.getState().app?.projects.find(({ id }) => id === projectId)?.path;
      const names = fileNames(text, folder, from, to);
      if (names.length === 0) {
        answer(undefined);
        return;
      }
      const link = ({ start, end, line, file }: FileName & { file: string }): ILink => {
        const range: IBufferRange = { start: places[start], end: places[end - 1] };
        const activate = () => openFile(projectId, file, line).catch(showError);
        return { range, text: text.slice(start, end), activate: () => void activate() };
      };
      bridge
        .invoke(
          "existingFiles",
          tabId,
          names.map(({ path }) => path),
        )
        .then((found) => answer(linkedFiles(names, found).map(link)))
        .catch(() => answer(undefined));
    },
  });
}
