import { aboutAgent } from "@shared/agents";
import { t } from "@shared/texts";
import type { ChatInfo, ProviderId } from "@shared/types";

export interface Token {
  kind: "command" | "file";
  /** What has been typed after `/` or `@`. */
  query: string;
  /** Place of the token in the text; it ends at the caret. */
  start: number;
}

/** What the user is typing right before the caret: a command at the very start or a file anywhere. */
export function tokenAt(text: string, caret: number): Token | null {
  const before = text.slice(0, caret);
  const command = before.match(/^\/(\S*)$/);
  if (command) return { kind: "command", query: command[1], start: 0 };
  const file = before.match(/(?:^|\s)@([^\s@]*)$/);
  return file ? { kind: "file", query: file[1], start: caret - file[1].length - 1 } : null;
}

export function mention(path: string): string {
  return /\s/.test(path) ? `@"${path}"` : `@${path}`;
}

/** Puts the choice in the place of the token and says where the caret goes. */
export function complete(text: string, caret: number, token: Token, choice: string): { text: string; caret: number } {
  const start = `${text.slice(0, token.start)}${choice} `;
  return { text: start + text.slice(caret).replace(/^ /, ""), caret: start.length };
}

/** What to look for among the past conversations if the message is `/resume`; the agents know it only in a terminal. */
export function resumeQuery(message: string): string | null {
  return (
    message
      .trim()
      .match(/^\/resume(?:\s+(.*))?$/)
      ?.map((part) => part ?? "")[1] ?? null
  );
}

export type InfoPage = "status" | "usage";

/** The page of the panel, if the message is `/status` or `/usage`: as text of the agent they are hard to read. */
export function infoPage(message: string): InfoPage | null {
  const page = message.trim().match(/^\/(status|usage)$/)?.[1];
  return page ? (page as InfoPage) : null;
}

/** What `/btw` asks beside the conversation, or an empty text without a question. Some agents have more names for it. */
export function sideQuestion(message: string, provider: ProviderId): string | null {
  const [, name, question = ""] = message.trim().match(/^\/(btw|side)(?:\s+([\s\S]*))?$/) ?? [];
  return name && aboutAgent(provider).sideCommands.includes(name) ? question : null;
}

/** The commands of the agent together with those the app takes itself. `hasPast`: past conversations can be looked for. */
export function withOwn(commands: ChatInfo["commands"], provider: ProviderId, hasPast = true): ChatInfo["commands"] {
  const own = [
    ...(hasPast ? [{ name: "resume", description: t().chat.resume }] : []),
    { name: "status", description: t().info.aboutStatus },
    { name: "usage", description: t().info.aboutUsage },
    ...(aboutAgent(provider).sideCommands.includes("btw") ? [{ name: "btw", description: t().aside.about }] : []),
  ];
  return [...own, ...commands.filter(({ name }) => !own.some((one) => one.name === name))];
}

/** Commands whose name starts with the query go first, then those that contain it. */
export function pickCommands<T extends { name: string }>(commands: T[], query: string): T[] {
  const wanted = query.toLowerCase();
  const names = commands.map((command) => ({ command, at: command.name.toLowerCase().indexOf(wanted) }));
  return names
    .filter(({ at }) => at >= 0)
    .sort((a, b) => Math.sign(a.at) - Math.sign(b.at) || a.command.name.localeCompare(b.command.name))
    .slice(0, 50)
    .map(({ command }) => command);
}
