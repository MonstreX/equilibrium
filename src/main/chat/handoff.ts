import { rm, writeFile } from "node:fs/promises";
import { isDone, isTaskStep, tasksOf } from "@shared/tasks";
import { t } from "@shared/texts";
import type { ChatItem, Project } from "@shared/types";
import { hostPath, joinEnv } from "../env/paths";
import { isLost } from "./chain";
import type { Loaded } from "./past";

/** Letters of all of it: an agent has to read them before it begins. */
const MOST = 60_000;
/** Letters of one message or answer. */
const LONGEST = 8_000;
const ACTION_LENGTH = 160;
const MOST_SUMMARY = 20_000;
const MOST_TASKS = 8_000;
/** Of the line above a block, and of the titles and remarks between the parts. */
const [TITLE, TITLES] = [24, 300];
/** More files of one name mean that something is wrong. */
const MOST_FILES = 100;

const cut = (text: string, most: number): string => (text.length > most ? `${text.slice(0, most).trimEnd()}…` : text);

interface Block {
  from: "user" | "agent";
  text: string;
  /** Stands in a list with its neighbours. */
  isAction?: boolean;
}

/** One line about an action: its name and what it was done with. Its result can be seen in the project. */
function actionOf({ name, input, status }: Extract<ChatItem, { type: "tool" }>): string {
  const changes = [input.changes, input.edits].find(Array.isArray) as
    | { path?: string; file_path?: string }[]
    | undefined;
  const isText = (one: unknown): one is string => typeof one === "string" && one.trim() !== "";
  const paths = changes?.map((one) => one.path ?? one.file_path).join(", ");
  const { file_path, path, command, pattern, description, query, url } = input;
  const files = Array.isArray(input.files) ? input.files : [];
  const main = [paths, file_path, path, command, pattern, description, query, url].find(isText);
  const about = [main, ...files].filter(isText).join(", ");
  const line = about ? `: ${cut(about.replace(/\s+/g, " ").trim(), ACTION_LENGTH)}` : "";
  return `- ${name.replace(/^(Codex|Acp)(?=.)/, "")}${line}${status === "error" ? ` (${t().handoff.failed})` : ""}`;
}

function blockOf(item: ChatItem): Block | undefined {
  if (item.type === "user") {
    const images = item.images?.map(() => t().conversation.image) ?? [];
    const text = [cut(item.text.trim(), LONGEST), ...images].filter(Boolean).join("\n");
    return text ? { from: "user", text } : undefined;
  }
  if (item.type === "text") return { from: "agent", text: cut(item.text.trim(), LONGEST) };
  if (item.type === "question") {
    const lines = item.questions.map(({ question }) => `- ${question} → ${item.answers?.[question] ?? "—"}`);
    return { from: "agent", text: lines.join("\n"), isAction: true };
  }
  // The steps of a subagent are its own matter, and the list of tasks stands by itself.
  if (item.type !== "tool" || item.parentId || isTaskStep(item)) return undefined;
  return { from: "agent", text: actionOf(item), isAction: true };
}

/** The newest blocks there is room for, and the first message of the user: it mostly says what all is about. */
function chosen(blocks: Block[], room: number): { first?: Block; rest: Block[]; isCut: boolean } {
  const sizeOf = (block?: Block) => (block ? block.text.length + TITLE : 0);
  let [size, from] = [sizeOf(blocks.find((block) => block.from === "user")), blocks.length];
  while (from > 0 && size + sizeOf(blocks[from - 1]) <= room) size += sizeOf(blocks[--from]);
  const first = blocks.slice(0, from).find((block) => block.from === "user");
  return { first, rest: blocks.slice(from), isCut: from > (first ? 1 : 0) };
}

/** Whose words they are is said only where the one who speaks changes. */
function talk(blocks: Block[]): string {
  return blocks
    .map((block, index) => {
      const before = blocks[index - 1];
      if (before?.from !== block.from)
        return `${index > 0 ? "\n\n" : ""}### ${t().handoff[block.from]}\n\n${block.text}`;
      return `${before.isAction && block.isAction ? "\n" : "\n\n"}${block.text}`;
    })
    .join("");
}

/** What the file says about itself. */
export interface Handed {
  title: string;
  /** The agent the conversation was held with. */
  agent: string;
  /** Where it was held, if the work goes on in another project. */
  folder?: string;
  /** Instead of the usual words about a record in a file. */
  intro?: string;
  /** What matters next, in the words of the user. */
  focus?: string;
}

/** What the agent of the conversation is asked for. It has all of it in its memory and needs no tools. */
export const ASK_FOR_HANDOFF = (focus?: string): string =>
  `The user hands this work over to another agent. It starts with an empty memory and knows nothing of this conversation. Write the handoff document for it now; your whole answer is saved as a file.

Write Markdown in the language the user writes in. Use these sections with translated titles, in this order, and leave out those that would be empty:
## Goal: what the user wants and why, with their requirements and limits
## State: what is done and what is not, with the files, branches and commands it is about
## Decisions: what was decided and why, and what the user has refused
## Dead ends: what was tried and did not work, so that nobody tries it again
## Open problems: known failures with the exact text of the errors, and questions the user has to answer
## Next steps: in their order; the first one so exact that the agent can begin with it at once
## How to check: the commands and what they show if all is well

Name files, documents and commits by their paths or names and do not copy their content. Say what was verified and what is only assumed. Never write passwords, tokens or keys, only where they are kept. No title above the sections, no greeting, no closing words.${
    focus?.trim() ? `\n\nWhat the user says about the work that comes next:\n${focus.trim()}` : ""
  }`;

function head(intro: string, { title, folder, focus }: Handed): (string | undefined)[] {
  const words = t().handoff;
  return [
    `# ${words.title(title)}`,
    folder ? `${intro} ${words.folder(folder)}` : intro,
    focus && `## ${words.focus}\n\n${focus}`,
  ];
}

/** The document an agent has written, without the fence some put around it. */
export function handoffNote(text: string, about: Handed): string {
  const inside = text.trim().match(/^```(?:markdown|md)?\n([\s\S]*)\n```$/)?.[1] ?? text.trim();
  return `${[...head(t().handoff.written(about.agent), about), inside].filter(Boolean).join("\n\n")}\n`;
}

/** What another agent has to know to go on. No agent is asked for it: the limits of its account may be used up. */
export function handoffText({ items, summary, hasGap }: Loaded, about: Handed): string {
  const words = t().handoff;
  const tasks = tasksOf(items).map((task) => `- [${isDone(task) ? "x" : " "}] ${task.text}`);
  const before = [
    ...head(about.intro ?? words.about(about.agent), about),
    items.some(isLost) && words.missing,
    summary && `## ${words.summary}\n\n${cut(summary.trim(), MOST_SUMMARY)}`,
    tasks.length > 0 && `## ${words.tasks}\n\n${cut(tasks.join("\n"), MOST_TASKS)}`,
  ].filter(Boolean);
  const { first, rest, isCut } = chosen(
    items.filter((item) => item.type !== "user" || !item.queued).flatMap((item) => blockOf(item) ?? []),
    MOST - before.join("\n\n").length - TITLES,
  );
  const parts = [
    ...before,
    (hasGap || rest.length > 0) && `## ${summary ? words.since : words.talk}`,
    first && talk([first]),
    (hasGap || isCut) && words.leftOut,
    talk(rest),
  ];
  return `${parts.filter(Boolean).join("\n\n")}\n`;
}

/**
 * Writes the file into the folder of the project and returns its name. What is there already stays as it is. If the user
 * gives up meanwhile, the file is taken away again.
 */
export async function writeHandoff({ env, path }: Project, content: string, signal?: AbortSignal): Promise<string> {
  for (let number = 1; number <= MOST_FILES; number++) {
    const name = number === 1 ? "HANDOFF.md" : `HANDOFF-${number}.md`;
    const file = hostPath(env, joinEnv(env, path, name));
    try {
      await writeFile(file, content, { flag: "wx" });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      continue;
    }
    if (signal?.aborted) await rm(file);
    signal?.throwIfAborted();
    return name;
  }
  throw new Error(t().handoff.tooMany);
}
