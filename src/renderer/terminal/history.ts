import type { Completion } from "@shared/api";

/** Every command once, at the place where it was used last. */
export function uniqueLast(commands: string[]): string[] {
  return [...new Set(commands.toReversed())].reverse();
}

/** Commands with all the words of `query`, the last used one first. */
export function findCommands(commands: string[], query: string, limit = 50): string[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const fits = (command: string) => words.every((word) => command.toLowerCase().includes(word));
  return uniqueLast(commands).reverse().filter(fits).slice(0, limit);
}

/** Goes through older commands and back; what was being typed is at the end. */
export class HistoryWalk {
  private commands: Promise<string[]> | null = null;
  /** Not set before the commands are there. */
  private place: number | undefined;
  private typed = "";

  /**
   * The next command, or `null` if there is none in this direction or the walk has ended meanwhile. `load` is asked once
   * for every walk.
   */
  async step(direction: -1 | 1, text: string, load: () => Promise<string[] | null>): Promise<string | null> {
    if (!this.commands) {
      if (direction > 0) return null;
      this.typed = text;
      this.place = undefined;
      this.commands = load().then((commands) => uniqueLast(commands ?? []));
    }
    const walk = this.commands;
    const commands = await walk.catch((error) => {
      if (this.commands === walk) this.end();
      throw error;
    });
    if (this.commands !== walk) return null;
    const place = this.place ?? commands.length;
    const next = place + direction;
    if (next < 0 || next > commands.length) return null;
    this.place = next;
    return commands[next] ?? this.typed;
  }

  /** The text has been changed or entered, so the next walk begins at its end. */
  end(): void {
    this.commands = null;
  }
}

/** A text with the place of the caret in it. */
export interface Edited {
  text: string;
  caret: number;
}

export function applyCompletion({ text }: Edited, { from, length, names }: Completion, index: number): Edited {
  const name = names[index];
  return { text: text.slice(0, from) + name + text.slice(from + length), caret: from + name.length };
}
