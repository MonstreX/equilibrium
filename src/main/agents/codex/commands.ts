import { t } from "@shared/texts";
import type { ChatInfo } from "@shared/types";

export interface Skill {
  name: string;
  description: string;
  path: string;
  enabled: boolean;
}

/** Codex takes no commands in messages: the model would read it as text. It has a request of its own, without further words. */
export const isCompact = (text: string): boolean => /^\/compact(\s|$)/.test(text.trim());

export function commandsOf(skills: Skill[]): ChatInfo["commands"] {
  const own = { name: "compact", description: t().conversation.compact };
  return [
    own,
    ...skills.map(({ name, description }) => ({ name, description })).filter(({ name }) => name !== own.name),
  ];
}

/** The chat calls a skill by `/name`, and Codex by `$name`. */
export function wordsOf(text: string, skills: Skill[]): Record<string, unknown>[] {
  const called = text.match(/^\/(\S+)/)?.[1];
  const skill = skills.find(({ name }) => name === called);
  if (!skill) return text ? [{ type: "text", text, text_elements: [] }] : [];
  const { name, path } = skill;
  return [
    { type: "skill", name, path },
    { type: "text", text: `$${text.slice(1)}`, text_elements: [] },
  ];
}
