const CODE = /`[^`]*`/g;
const LATIN = /[a-z]/gi;
const OTHER = /[^\p{ASCII}\P{L}]/gu;

/** Code and names of files say nothing about the language of a text. */
function isMostlyLatin(text: string): boolean {
  const plain = text.replace(CODE, "");
  return (plain.match(LATIN)?.length ?? 0) >= (plain.match(OTHER)?.length ?? 0);
}

/**
 * Newer models send what they tell the user between two actions as a block of thoughts, too: on its own, behind the real
 * thoughts if there are any. Nothing in the block says which it is. A single one is known only by its language: summaries of
 * thoughts are in English, and a note is in the language of the user.
 */
export const isNote = (text: string, isAfterThought: boolean): boolean => isAfterThought || !isMostlyLatin(text);
