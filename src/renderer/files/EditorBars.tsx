import { t } from "@shared/texts";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { IconButton } from "../components/IconButton";
import type { Find } from "./useFind";

/** The bar over the text; a new object asks it to take the focus again. */
export interface Bar {
  kind: "find" | "replace" | "row";
}

interface Props {
  bar: Bar;
  /** Keys that work here as well as in the text. */
  onKeyDown(event: KeyboardEvent): void;
  onClose(): void;
}

function useFocus(bar: Bar) {
  const input = useRef<HTMLInputElement>(null);
  // Every new object takes the focus, also one of the same kind.
  useEffect(() => {
    if (!bar) return;
    input.current?.focus();
    input.current?.select();
  }, [bar]);
  return input;
}

function summary({ matches, current }: Find): string {
  if (matches.length === 0) return t().terminal.notFound;
  return current < 0 ? t().terminal.found(matches.length) : t().terminal.position(current + 1, matches.length);
}

function ReplaceRow({ find, onKeyDown }: { find: Find; onKeyDown: Props["onKeyDown"] }) {
  const [by, setBy] = useState("");
  const { replace, replaceOne, replaceAll } = t().files;
  return (
    <div className="search-bar__row">
      <input
        className="field"
        aria-label={replace}
        placeholder={replace}
        value={by}
        onChange={(event) => setBy(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return onKeyDown(event);
          if (event.ctrlKey && event.altKey) find.replaceAll(by);
          else find.replace(by);
        }}
      />
      <button type="button" className="button" title="Enter" onClick={() => find.replace(by)}>
        {replaceOne}
      </button>
      <button type="button" className="button" title="Ctrl+Alt+Enter" onClick={() => find.replaceAll(by)}>
        {replaceAll}
      </button>
    </div>
  );
}

export function FindBar({ bar, find, onKeyDown, onClose }: Props & { find: Find }) {
  const input = useFocus(bar);
  const { wanted, matches } = find;
  return (
    <search className="search-bar search-bar--rows">
      <div className="search-bar__row">
        <input
          ref={input}
          className="field"
          type="search"
          aria-label={t().files.find}
          placeholder={t().files.find}
          value={wanted}
          onChange={(event) => find.want({ wanted: event.target.value })}
          onKeyDown={(event) => (event.key === "Enter" ? find.step(event.shiftKey) : onKeyDown(event))}
        />
        <button
          type="button"
          className="icon-button"
          aria-label={t().files.matchCase}
          title={t().files.matchCase}
          aria-pressed={find.matchCase}
          onClick={() => find.want({ matchCase: !find.matchCase })}
        >
          Aa
        </button>
        <span
          className={`search-bar__result${matches.length === 0 ? " search-bar__result--none" : ""}`}
          aria-live="polite"
        >
          {wanted && summary(find)}
        </span>
        <IconButton
          icon="up"
          label={t().terminal.previous}
          title={`${t().terminal.previous} (Shift+F3)`}
          onClick={() => find.step(true)}
        />
        <IconButton
          icon="down"
          label={t().terminal.next}
          title={`${t().terminal.next} (F3)`}
          onClick={() => find.step(false)}
        />
        <IconButton icon="close" label={t().terminal.closeSearch} onClick={onClose} />
      </div>
      {bar.kind === "replace" && <ReplaceRow find={find} onKeyDown={onKeyDown} />}
    </search>
  );
}

/** Asks for the number of a row. */
export function RowBar({ bar, rows, onGo, onKeyDown, onClose }: Props & { rows: number; onGo(row: number): void }) {
  const input = useFocus(bar);
  const [row, setRow] = useState("");
  const label = t().files.goToRow(rows);
  return (
    <div className="search-bar">
      <input
        ref={input}
        className="field"
        inputMode="numeric"
        aria-label={label}
        placeholder={label}
        value={row}
        onChange={(event) => setRow(event.target.value.replace(/\D/g, ""))}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return onKeyDown(event);
          event.preventDefault();
          onClose();
          if (row) onGo(Number(row));
        }}
      />
    </div>
  );
}
