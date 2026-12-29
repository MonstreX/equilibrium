import { t } from "@shared/texts";
import { type KeyboardEvent, type RefObject, useEffect, useRef, useState } from "react";
import { IconButton } from "../components/IconButton";
import { keyName } from "../files/commands";
import { isElsewhere } from "./InfoPanel";
import { firstOf, type Marks, type Match, mark, reveal, searchIn, unmark } from "./search";

/** The conversation changes while the agent answers; it is searched again at most this often. */
const AGAIN_MS = 150;

interface Found {
  wanted: string;
  matches: Match[];
  /** -1: none. */
  current: number;
}

/** Whether a key that was pressed there is meant for this conversation. */
type IsOurs = (target: EventTarget | null) => boolean;

const inChat: IsOurs = (target) => !isElsewhere(target);

/** Whether the search is open; every new object asks it to take the focus again. */
export function useSearchKey(isOurs = inChat): [object | null, () => void] {
  const [asked, setAsked] = useState<object | null>(null);
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (keyName(event) !== "Ctrl+KeyF" || !isOurs(event.target)) return;
      event.preventDefault();
      setAsked({});
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [isOurs]);
  return [asked, () => setAsked(null)];
}

function useSearch(list: RefObject<HTMLElement | null>, marks: Marks) {
  const [found, setFound] = useState<Found>({ wanted: "", matches: [], current: -1 });
  const { wanted, matches, current } = found;
  useEffect(() => {
    const root = list.current;
    if (!root || !wanted) return;
    let timer = 0;
    const again = () => {
      timer = 0;
      const matches = searchIn(root, wanted);
      setFound(({ current }) => ({ wanted, matches, current: Math.min(current, matches.length - 1) }));
    };
    const observer = new MutationObserver(() => {
      timer ||= window.setTimeout(again, AGAIN_MS);
    });
    observer.observe(root, { childList: true, characterData: true, subtree: true });
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [list, wanted]);
  useEffect(() => mark(matches, current, marks), [matches, current, marks]);
  useEffect(() => () => unmark(marks), [marks]);

  const search = (text: string, choose: (matches: Match[], root: Element) => number) => {
    const root = list.current;
    if (!root) return;
    const matches = searchIn(root, text);
    const current = choose(matches, root);
    setFound({ wanted: text, matches, current });
    if (matches[current]) reveal(matches[current], root);
  };
  const want = (text: string) => search(text, firstOf);
  const step = (back: boolean) =>
    search(wanted, ({ length }) => {
      if (back) return current <= 0 ? length - 1 : Math.min(current, length) - 1;
      return length > 0 ? (current + 1) % length : -1;
    });
  return { ...found, want, step };
}

function summary({ matches, current }: Found): string {
  if (matches.length === 0) return t().terminal.notFound;
  return current < 0 ? t().terminal.found(matches.length) : t().terminal.position(current + 1, matches.length);
}

interface Props {
  /** The conversation. */
  list: RefObject<HTMLElement | null>;
  asked: object;
  isOurs?: IsOurs;
  marks?: Marks;
  onClose(): void;
}

export function ChatSearch({ list, asked, isOurs = inChat, marks = "found", onClose }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const search = useSearch(list, marks);
  const { wanted, matches, want, step } = search;
  // Every new object takes the focus.
  useEffect(() => {
    if (!asked) return;
    input.current?.focus();
    input.current?.select();
  }, [asked]);
  const onKeyDown = (event: KeyboardEvent | globalThis.KeyboardEvent) => {
    // On a button Enter presses the button.
    const goesOn = event.key === "F3" || (event.key === "Enter" && event.target === input.current);
    if (goesOn) step(event.shiftKey);
    else if (event.key === "Escape") onClose();
    else return;
    // Esc also closes the panel of `/status`, but only one thing at a time.
    event.preventDefault();
  };
  // The keys work in the whole chat, such as in the message field.
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (!event.defaultPrevented && isOurs(event.target)) onKeyDown(event);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });
  return (
    <search className="search-bar" onKeyDown={onKeyDown}>
      <input
        ref={input}
        className="field"
        type="search"
        aria-label={t().chat.search}
        placeholder={t().chat.search}
        value={wanted}
        onChange={(event) => want(event.target.value)}
      />
      <span
        className={`search-bar__result${matches.length === 0 ? " search-bar__result--none" : ""}`}
        aria-live="polite"
      >
        {wanted && summary(search)}
      </span>
      <IconButton
        icon="up"
        label={t().terminal.previous}
        title={`${t().terminal.previous} (Shift+F3)`}
        onClick={() => step(true)}
      />
      <IconButton
        icon="down"
        label={t().terminal.next}
        title={`${t().terminal.next} (F3)`}
        onClick={() => step(false)}
      />
      <IconButton icon="close" label={t().terminal.closeSearch} onClick={onClose} />
    </search>
  );
}
