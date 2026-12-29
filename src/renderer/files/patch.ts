export interface PatchLine {
  kind: "same" | "added" | "removed";
  text: string;
  /** Numbers of the line in the old and the new file. */
  old?: number;
  fresh?: number;
}

export interface Hunk {
  /** What git shows after the numbers, usually the name of the function. */
  title: string;
  lines: PatchLine[];
}

export interface FilePatch {
  path: string;
  oldPath?: string;
  state: "changed" | "added" | "removed" | "renamed";
  binary: boolean;
  hunks: Hunk[];
}

export interface Row {
  left?: PatchLine;
  right?: PatchLine;
}

/** git puts a name with unusual characters in quotes and ends a name with spaces with a tab. */
function nameOf(text: string): string {
  const name = text.replace(/\t$/, "");
  return /^".*"$/.test(name) ? name.slice(1, -1).replace(/\\(["\\])/g, "$1") : name;
}

function startFile(line: string): FilePatch {
  // Files without lines have their names only here, and both of them are then the same.
  const path = line.match(/^diff --git "?a\/(.*?)"? "?b\/\1"?$/)?.[1] ?? "";
  return { path, state: "changed", binary: false, hunks: [] };
}

/** Lines between the name of a file and its first change. */
function readHeader(file: FilePatch, line: string): void {
  if (line.startsWith("new file")) file.state = "added";
  if (line.startsWith("deleted file")) file.state = "removed";
  if (line.startsWith("rename from ")) {
    file.state = "renamed";
    file.oldPath = nameOf(line.slice("rename from ".length));
  }
  if (line.startsWith("rename to ")) file.path = nameOf(line.slice("rename to ".length));
  if (line.startsWith("--- ") && !line.startsWith("--- /dev/null")) file.path = nameOf(line.slice(4)).slice(2);
  if (line.startsWith("+++ ") && !line.startsWith("+++ /dev/null")) file.path = nameOf(line.slice(4)).slice(2);
  if (line.startsWith("Binary files ")) file.binary = true;
}

const PLACE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/;

/** Reads the lines of one change. A removed line may look like a header, so the lines are counted. */
class HunkReader {
  readonly hunk: Hunk;
  private old: number;
  private fresh: number;
  private oldLeft: number;
  private freshLeft: number;

  constructor([, old, oldCount = "1", fresh, freshCount = "1", title]: RegExpMatchArray) {
    this.hunk = { title, lines: [] };
    this.old = Number(old);
    this.oldLeft = Number(oldCount);
    this.fresh = Number(fresh);
    this.freshLeft = Number(freshCount);
  }

  get finished(): boolean {
    return this.oldLeft <= 0 && this.freshLeft <= 0;
  }

  read(line: string): void {
    const sign = line.charAt(0);
    // "\\ No newline at end of file" is no line of the file.
    if (sign === "\\") return;
    const text = line.slice(1);
    if (sign === "+") this.hunk.lines.push({ kind: "added", text, fresh: this.fresh++ });
    else if (sign === "-") this.hunk.lines.push({ kind: "removed", text, old: this.old++ });
    else this.hunk.lines.push({ kind: "same", text, old: this.old++, fresh: this.fresh++ });
    if (sign !== "+") this.oldLeft--;
    if (sign !== "-") this.freshLeft--;
  }
}

/** Reads the output of `git diff`. */
export function parsePatch(text: string): FilePatch[] {
  const files: FilePatch[] = [];
  let reader: HunkReader | undefined;
  // What follows the last line end is no line, also if the text is cut there.
  for (const line of text.replace(/\n$/, "").split("\n")) {
    if (reader && !reader.finished) {
      reader.read(line);
      continue;
    }
    if (line.startsWith("diff --git ")) {
      reader = undefined;
      files.push(startFile(line));
      continue;
    }
    const file = files.at(-1);
    const place = line.match(PLACE);
    if (file && place) {
      reader = new HunkReader(place);
      file.hunks.push(reader.hunk);
    } else if (file && !reader) readHeader(file, line);
  }
  return files;
}

/** Puts removed lines next to the added ones that follow them. */
export function sideBySide(lines: PatchLine[]): Row[] {
  const rows: Row[] = [];
  let removed: PatchLine[] = [];
  let added: PatchLine[] = [];
  const finish = () => {
    const count = Math.max(removed.length, added.length);
    for (let index = 0; index < count; index++) rows.push({ left: removed[index], right: added[index] });
    removed = [];
    added = [];
  };
  for (const line of lines) {
    if (line.kind === "removed") {
      if (added.length > 0) finish();
      removed.push(line);
    } else if (line.kind === "added") added.push(line);
    else {
      finish();
      rows.push({ left: line, right: line });
    }
  }
  finish();
  return rows;
}

export function countLines(file: FilePatch, kind: PatchLine["kind"]): number {
  return file.hunks.reduce((sum, hunk) => sum + hunk.lines.filter((line) => line.kind === kind).length, 0);
}
