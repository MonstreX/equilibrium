import { t } from "@shared/texts";
import type { SearchAddon } from "@xterm/addon-search";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { IconButton } from "../components/IconButton";

interface Props {
  search: SearchAddon;
  onClose(): void;
}

/** The addon counts the matches only when it marks them. */
const OPTIONS = { decorations: { matchOverviewRuler: "#888888", activeMatchColorOverviewRuler: "#ffffff" } };

function summary({ resultIndex, resultCount }: { resultIndex: number; resultCount: number }): string {
  if (resultCount === 0) return t().terminal.notFound;
  // Above a thousand matches the addon does not say which one is shown.
  return resultIndex < 0 ? t().terminal.found(resultCount) : t().terminal.position(resultIndex + 1, resultCount);
}

export function SearchBar({ search, onClose }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [result, setResult] = useState({ resultIndex: -1, resultCount: 0 });

  useEffect(() => {
    input.current?.focus();
    const results = search.onDidChangeResults(setResult);
    return () => {
      results.dispose();
      search.clearDecorations();
    };
  }, [search]);

  const find = (value: string, back: boolean) => {
    if (back) search.findPrevious(value, OPTIONS);
    else search.findNext(value, OPTIONS);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") onClose();
    if (event.key === "Enter") find(text, !event.shiftKey);
  };

  return (
    <search className="search-bar">
      <input
        ref={input}
        className="field"
        type="search"
        aria-label={t().terminal.search}
        placeholder={t().terminal.search}
        value={text}
        onKeyDown={onKeyDown}
        onChange={(event) => {
          setText(event.target.value);
          find(event.target.value, true);
        }}
      />
      <span
        className={`search-bar__result${result.resultCount === 0 ? " search-bar__result--none" : ""}`}
        aria-live="polite"
      >
        {text && summary(result)}
      </span>
      <IconButton icon="up" label={t().terminal.previous} onClick={() => find(text, true)} />
      <IconButton icon="down" label={t().terminal.next} onClick={() => find(text, false)} />
      <IconButton icon="close" label={t().terminal.closeSearch} onClick={onClose} />
    </search>
  );
}
