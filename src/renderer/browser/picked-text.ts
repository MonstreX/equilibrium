import type { PickedElement } from "@shared/picked";
import { t } from "@shared/texts";

/** The next number of an element in a message that is being written. */
export function nextNumber(draft: string): number {
  const numbers = [...draft.matchAll(/^(\d{1,4})\. .*\n> /gm)].map(([, number]) => Number(number));
  return Math.max(0, ...numbers) + 1;
}

/**
 * What an agent has to know of an element, at the end of what is in the field already. The words of the page stand only in
 * the quote.
 */
export function withPicked(draft: string, number: number, picked: PickedElement, note: string): string {
  const { picking } = t();
  const { name, url, frame, selector, width, height, role, text } = picked;
  const facts = [
    picking.size(width, height),
    ...(role ? [picking.role(role)] : []),
    ...(text ? [picking.text(text)] : []),
  ];
  const wish = note.trim().replace(/\s+/g, " ");
  const lines = [
    `${number}. ${picking.place(name, url)}${wish ? `: ${wish}` : ""}`,
    `> ${picking.selector(selector)}`,
    ...(frame ? [`> ${picking.frame(frame)}`] : []),
    `> ${facts.join(", ")}`,
  ];
  const before = draft.trimEnd();
  return `${before ? `${before}\n\n` : ""}${lines.join("\n")}\n\n`;
}
