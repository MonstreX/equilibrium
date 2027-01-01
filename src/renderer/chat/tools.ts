import { shownBy, showTool } from "@shared/pictures";
import { type Texts, t } from "@shared/texts";
import type { ChatItem } from "@shared/types";
import type { SideLine } from "../code/sides";

export type ToolItem = Extract<ChatItem, { type: "tool" }>;

export interface ToolLine {
  /** What kind of action it is. */
  title: string;
  /** The command, the file or the question, in one line. */
  detail: string;
}

/** The change of one file. */
export interface FileDiff {
  path: string;
  /** Names the file where it is not clear which one it is. */
  title?: string;
  lines: SideLine[];
}

type Input = Record<string, unknown>;

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** Path without the folder of the project. */
export function shortPath(path: string, project: string): string {
  const folder = project.replace(/[\\/]+$/, "");
  const rest = path.slice(folder.length);
  // Only Windows does not care about the case of letters.
  const spelling = (value: string) => (/^([a-z]:|\\\\)/i.test(folder) ? value.toLowerCase() : value);
  const inside = spelling(path).startsWith(spelling(folder)) && /^[\\/]+./.test(rest);
  return inside ? rest.replace(/^[\\/]+/, "") : path;
}

export type ToolKind = keyof Texts["tools"]["titles"];

interface Known {
  kind: ToolKind;
  detail(input: Input, project: string): string;
}

const command: Known = { kind: "command", detail: (input) => text(input.command) };
const edit: Known = {
  kind: "edit",
  detail: (input, project) => shortPath(text(input.file_path ?? input.notebook_path), project),
};
const search: Known = {
  kind: "search",
  detail: (input, project) => {
    const [pattern, path] = [text(input.pattern), shortPath(text(input.path), project)];
    return pattern && path ? t().tools.searchIn(pattern, path) : pattern || path;
  },
};
const task: Known = { kind: "task", detail: (input) => text(input.description) };

interface CodexChange {
  path: string;
  kind: { type: string; move_path?: string | null };
  diff: string;
}

/** The changes of an agent that speaks the Agent Client Protocol, each as those of `Edit`. */
const editsOf = (input: Input) => (Array.isArray(input.edits) ? (input.edits as Input[]) : []);
const changesOf = (input: Input) => (Array.isArray(input.changes) ? (input.changes as CodexChange[]) : []);

/** The shell that a command of Codex starts, as nearly every one does, and what the shell gets. */
export function shellOf(command: string): { name: string; rest: string } | undefined {
  // Only a path in quotes has spaces.
  const [start, quoted, plain] = command.match(/^(?:"([^"]*)"|([^"\s]\S*)) /) ?? [];
  const name = (quoted ?? plain)?.match(/(powershell|pwsh|bash|zsh|sh)(?:\.exe)?'?$/i)?.[1];
  return start && name ? { name: name.toLowerCase(), rest: command.slice(start.length) } : undefined;
}

/** The user is interested in the command itself, not in its shell. */
export function shownCommand(command: string): string {
  const inner = shellOf(command)?.rest.match(/^(?:-\w+ )*?-(?:Command|l?c) (.+)$/is)?.[1];
  const quoted = inner?.match(/^(["'])(.*)\1$/s);
  return quoted?.[2] ?? inner ?? command;
}

const TOOLS = new Map<string, Known>(
  Object.entries({
    CodexCommand: { kind: "command", detail: (input) => shownCommand(text(input.command)) },
    CodexEdit: {
      kind: "edit",
      detail: (input, project) =>
        changesOf(input)
          .map(({ path }) => shortPath(path, project))
          .join(", "),
    },
    AcpEdit: {
      kind: "edit",
      detail: (input, project) =>
        editsOf(input)
          .map((one) => shortPath(text(one.file_path), project))
          .join(", "),
    },
    Bash: command,
    PowerShell: command,
    Read: { kind: "read", detail: (input, project) => shortPath(text(input.file_path), project) },
    Edit: edit,
    Write: edit,
    NotebookEdit: edit,
    Grep: search,
    Glob: search,
    Task: task,
    Agent: task,
    WebSearch: { kind: "webSearch", detail: (input) => text(input.query) },
    WebFetch: { kind: "page", detail: (input) => text(input.url) },
    Skill: { kind: "skill", detail: (input) => text(input.skill) },
    ExitPlanMode: { kind: "plan", detail: () => "" },
    CodexPicture: { kind: "picture", detail: (input) => text(input.description) },
  } satisfies Record<string, Known>),
);

export const toolKind = (name: string): ToolKind | undefined => TOOLS.get(name)?.kind;

export function describeTool(name: string, input: Input, project: string): ToolLine {
  const known = TOOLS.get(name);
  if (known) return { title: t().tools.titles[known.kind], detail: known.detail(input, project) };
  const shows = showTool({ name });
  if (shows)
    return { title: t().tools.shows[shows], detail: text(input.caption) || text(input.title) || text(input.path) };
  const server = name.match(/^mcp__(.+?)__(.+)$/);
  const first = Object.values(input).find((value) => typeof value === "string");
  const actions: Record<string, string> = t().tools.browser;
  if (server?.[1] === "ade-browser") {
    return { title: `${t().browser.name}: ${actions[server[2]] ?? server[2]}`, detail: text(first) };
  }
  return { title: server ? `${server[1]}: ${server[2]}` : name, detail: text(first) };
}

/** Lines of an edit: the common start and end stay, the middle is replaced. */
export function diffLines(before: string, after: string): SideLine[] {
  const old = before ? before.split("\n") : [];
  const fresh = after ? after.split("\n") : [];
  let start = 0;
  while (start < old.length && start < fresh.length && old[start] === fresh[start]) start++;
  let end = 0;
  while (
    end < old.length - start &&
    end < fresh.length - start &&
    old[old.length - 1 - end] === fresh[fresh.length - 1 - end]
  ) {
    end++;
  }
  const lines = (kind: SideLine["kind"], part: string[]) => part.map((line): SideLine => ({ kind, text: line }));
  return [
    ...lines("same", old.slice(0, start)),
    ...lines("removed", old.slice(start, old.length - end)),
    ...lines("added", fresh.slice(start, fresh.length - end)),
    ...lines("same", old.slice(old.length - end)),
  ];
}

/** Fields that have a form of their own on the card, or stand in its title. */
const SHOWN: Record<string, string[]> = {
  Bash: ["command"],
  PowerShell: ["command"],
  ExitPlanMode: ["plan"],
  Edit: ["file_path", "old_string", "new_string"],
  Write: ["file_path", "content"],
  NotebookEdit: ["notebook_path", "new_source"],
  CodexCommand: ["command"],
  CodexEdit: ["changes"],
  AcpEdit: ["edits"],
  CodexPicture: ["description"],
};

/** Fields that say nothing new while they are off. Of any other tool `false` may be what matters most. */
const OFF: Record<string, string[]> = {
  Bash: ["run_in_background"],
  PowerShell: ["run_in_background"],
  Edit: ["replace_all"],
};

/** Everything else the agent has asked for. Of an unknown tool this is the whole request. */
export function otherInput(name: string, input: Input): Input | null {
  const known = (key: string, value: unknown) =>
    SHOWN[name]?.includes(key) || (value === false && OFF[name]?.includes(key));
  const rest = Object.entries(input).filter(([key, value]) => !known(key, value));
  return rest.length > 0 || !SHOWN[name] ? Object.fromEntries(rest) : null;
}

const SIGNS: Record<string, SideLine["kind"]> = { "+": "added", "-": "removed" };

/** Codex gives the whole text of a new or a deleted file, and a patch for a changed one. */
function changeLines({ kind, diff }: CodexChange): SideLine[] {
  const lines = diff.replace(/\n$/, "").split("\n");
  if (kind.type === "add") return lines.map((line): SideLine => ({ kind: "added", text: line }));
  if (kind.type === "delete") return lines.map((line): SideLine => ({ kind: "removed", text: line }));
  return lines.map((line): SideLine => {
    const sign = SIGNS[line[0]];
    return { kind: sign ?? "same", text: sign || line.startsWith(" ") ? line.slice(1) : line };
  });
}

/** The file a tool works with, if it is the only one. */
export function toolFile(input: Input): string | undefined {
  const changes = changesOf(input);
  return text(input.file_path) || (changes.length === 1 ? changes[0].path : undefined);
}

/** The changes a tool makes, if it changes files. */
export function toolDiffs(name: string, input: Input): FileDiff[] {
  const path = text(input.file_path ?? input.notebook_path);
  if (name === "Edit") return [{ path, lines: diffLines(text(input.old_string), text(input.new_string)) }];
  if (name === "Write") return [{ path, lines: diffLines("", text(input.content)) }];
  // The cells of a notebook are mostly written in it.
  if (name === "NotebookEdit") return [{ path: "cell.py", lines: diffLines("", text(input.new_source)) }];
  if (name === "AcpEdit")
    return editsOf(input).flatMap((one) => toolDiffs("Edit", one).map((diff) => ({ ...diff, title: diff.path })));
  if (name !== "CodexEdit") return [];
  const changes = changesOf(input);
  return changes.map((change) => {
    const { path, kind } = change;
    const title = kind.move_path ? `${path} → ${kind.move_path}` : path;
    const named = changes.length > 1 || kind.move_path;
    return { path, lines: changeLines(change), ...(named ? { title } : {}) };
  });
}

/**
 * Actions of a subtask go into its card. One whose subtask is not shown stands for itself, and so does what is meant for the
 * eyes of the user.
 */
export function groupTools(items: ChatItem[]): { top: ChatItem[]; nested: Map<string, ToolItem[]> } {
  const ids = new Set(items.map(({ id }) => id));
  const top: ChatItem[] = [];
  const nested = new Map<string, ToolItem[]>();
  for (const item of items) {
    if (item.type !== "tool" || !item.parentId || !ids.has(item.parentId) || shownBy(item)) top.push(item);
    else nested.set(item.parentId, [...(nested.get(item.parentId) ?? []), item]);
  }
  return { top, nested };
}
