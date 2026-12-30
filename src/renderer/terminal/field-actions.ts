import type { Completion } from "@shared/api";
import type { FieldAction } from "../keys";
import { bridge, copyText } from "../state";
import { applyCompletion, type Edited, findCommands, HistoryWalk } from "./history";
import type { TerminalSession } from "./session";

/** What is offered over the field: commands of the history, or names for the word that is being typed. */
export interface Offer {
  kind: "history" | "names";
  names: string[];
  marked: number;
}

/** A completion that has been put into the text; the next Tab takes its next name. */
interface Completed {
  before: Edited;
  completion: Completion;
  index: number;
  shown: string;
}

/** Puts text into the field as if it had been typed, so that Ctrl+Z works. */
export function replaceText(field: HTMLTextAreaElement, { text, caret }: Edited): void {
  field.focus();
  field.select();
  document.execCommand(text ? "insertText" : "delete", false, text);
  field.setSelectionRange(caret, caret);
}

/** What the keys of the input field do besides typing. The shell itself knows the history and the names. */
export class FieldActions {
  offer: Offer | null = null;
  private readonly walk = new HistoryWalk();
  private history: string[] = [];
  private completed: Completed | null = null;
  /** The app itself changes the text, so it has not been typed. */
  private changing = false;

  constructor(
    private readonly tabId: string,
    private readonly session: TerminalSession,
    /** The field, while it is there. */
    private readonly field: () => HTMLTextAreaElement | null,
    private readonly onOffer: (offer: Offer | null) => void,
  ) {}

  readonly actions: Record<FieldAction, () => void | Promise<void>> = {
    submit: () => this.submit(),
    cancel: () => this.cancel(),
    complete: () => this.complete(1),
    completeBack: () => this.complete(-1),
    older: () => this.step(-1),
    newer: () => this.step(1),
    find: () => this.find(),
    copy: () => {
      const field = this.field();
      if (field) copyText(field.value.slice(field.selectionStart, field.selectionEnd));
    },
    clearScreen: () => this.session.press("clear"),
    empty: () => (this.offer ? this.show(null) : this.clear()),
    leaveShell: () => this.session.press("leave"),
    search: () => this.session.openSearch(),
    pageUp: () => this.session.scrollPages(-1),
    pageDown: () => this.session.scrollPages(1),
  };

  /** Keys that work with the open list; the others go on to the text. */
  onListKey(key: string): boolean {
    const { offer } = this;
    if (!offer?.names.length) return false;
    const { names, marked, kind } = offer;
    const move = { ArrowDown: 1, ArrowUp: -1 }[key];
    if (move) this.show({ ...offer, marked: (marked + move + names.length) % names.length });
    else if (key === "Enter" || (key === "Tab" && kind === "history")) this.choose(marked);
    else return false;
    return true;
  }

  choose(index: number): void {
    const { offer, completed } = this;
    if (offer?.kind === "names" && completed) this.showName({ ...completed, index });
    else if (offer) this.put({ text: offer.names[index], caret: offer.names[index].length });
    this.show(null);
  }

  /** The text has been changed. */
  typed(): void {
    if (this.changing) return;
    this.walk.end();
    this.completed = null;
    if (this.offer?.kind === "history") this.search();
    else if (this.offer) this.show(null);
  }

  private get text(): string {
    return this.field()?.value ?? "";
  }

  private show(offer: Offer | null): void {
    this.offer = offer;
    this.onOffer(offer);
  }

  private put(edited: Edited): void {
    const field = this.field();
    if (!field) return;
    this.changing = true;
    replaceText(field, edited);
    this.changing = false;
  }

  private submit(): void {
    this.walk.end();
    this.completed = null;
    this.show(null);
    this.session.submit(() => this.text);
  }

  private clear(): void {
    this.walk.end();
    this.completed = null;
    if (this.text) this.put({ text: "", caret: 0 });
  }

  /** The shell shows that the command was given up, and a new prompt. */
  private cancel(): void {
    this.clear();
    this.show(null);
    this.session.press("cancel");
  }

  private showName(next: Completed): void {
    const { names } = next.completion;
    const edited = applyCompletion(next.before, next.completion, next.index);
    this.completed = { ...next, shown: edited.text };
    this.put(edited);
    this.show(names.length > 1 ? { kind: "names", names, marked: next.index } : null);
  }

  private async complete(step: 1 | -1): Promise<void> {
    const field = this.field();
    if (!field) return;
    const last = this.completed;
    const count = last?.completion.names.length ?? 0;
    if (last && last.shown === field.value && count > 1) {
      this.showName({ ...last, index: (last.index + step + count) % count });
      return;
    }
    const before = { text: field.value, caret: field.selectionStart };
    const again = last?.shown === before.text;
    const completion = await bridge.invoke("termComplete", this.tabId, before.text, before.caret, again);
    // The user may have gone on typing meanwhile.
    if (this.text === before.text && completion?.names.length) {
      this.showName({ before, completion, index: 0, shown: "" });
    }
  }

  private loadHistory(): Promise<string[] | null> {
    return bridge.invoke("termHistory", this.tabId);
  }

  private async step(direction: -1 | 1): Promise<void> {
    const text = await this.walk.step(direction, this.text, () => this.loadHistory());
    if (text !== null) this.put({ text, caret: text.length });
  }

  private async find(): Promise<void> {
    this.history = (await this.loadHistory()) ?? [];
    this.search();
  }

  private search(): void {
    this.show({ kind: "history", names: findCommands(this.history, this.text), marked: 0 });
  }
}
