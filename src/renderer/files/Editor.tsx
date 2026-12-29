import { t } from "@shared/texts";
import type { FileTab } from "@shared/types";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ThemedToken } from "shiki";
import { CodeLine } from "../code/CodeLine";
import { colour, MAX_COLOURED } from "../code/highlight";
import { commentLanguageOf, languageOf } from "../code/language";
import { numbered } from "../code/lines";
import { useSettings } from "../state";
import { useCaretFacts } from "../status/facts";
import { useTheme } from "../theme";
import type { Surface } from "./caret";
import { type Bar, FindBar, RowBar } from "./EditorBars";
import { type Coloured, keepColours } from "./editing";
import { lineShown, useFiles } from "./store";
import { useEditorKeys } from "./useEditorKeys";
import { useFind } from "./useFind";

/** The colours follow the text after this pause in typing. */
const PAUSE_MS = 200;

/** Colours of a text that changes all the time. */
function useColours(text: string, lines: string[], language: string | undefined) {
  const { syntax } = useTheme();
  const [known, setKnown] = useState<Coloured | null>(null);
  useEffect(() => {
    if (!language || text.length > MAX_COLOURED) return;
    let current = true;
    const timer = window.setTimeout(() => {
      colour(text, language, syntax, () => current).then(
        (tokens) => {
          if (current && tokens) setKnown({ lines: text.split("\n"), tokens });
        },
        (error) => console.warn("The code is shown without colours", error),
      );
    }, PAUSE_MS);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [text, language, syntax]);
  return useMemo(() => (known ? keepColours(known, lines) : []), [known, lines]);
}

const Line = memo(function Line({ text, tokens }: { text: string; tokens: ThemedToken[] | undefined }) {
  return (
    <li className="file-view__line">
      <CodeLine text={text} tokens={tokens} />
      {"\n"}
    </li>
  );
});

interface Props {
  tab: FileTab;
  text: string;
  onChange(text: string): void;
}

/** The text of a file that can be changed: a plain field, and under it the same text with colours and numbers. */
export function Editor({ tab, text, onChange }: Props) {
  const { wrapLines } = useSettings();
  const field = useRef<HTMLTextAreaElement>(null);
  const look = useRef<HTMLOListElement>(null);
  const lines = useMemo(() => text.split("\n"), [text]);
  const language = languageOf(tab.path);
  const colours = useColours(text, lines, language);
  // Drawing so many lines after every key would stop the window.
  const isPlain = text.length > MAX_COLOURED;
  const asked = useFiles((view) => view.lines[tab.id]);
  const [bar, setBar] = useState<Bar | null>(null);
  const getSurface = useCallback(
    (): Surface | null => (field.current ? { field: field.current, look: look.current } : null),
    [],
  );
  const getField = useCallback(() => field.current ?? undefined, []);
  useCaretFacts(getField);
  const find = useFind(getSurface, { lines, text, colours }, bar !== null && bar.kind !== "row");
  const keys = useEditorKeys({ getSurface, language: commentLanguageOf(tab.path), find, bar, setBar });

  useLayoutEffect(() => {
    const element = field.current;
    if (!element) return;
    element.setSelectionRange(0, 0);
    element.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (!asked) return;
    look.current?.children[asked - 1]?.scrollIntoView({ block: "center" });
    lineShown(tab.id);
  }, [asked, tab.id]);

  return (
    <>
      {bar?.kind === "row" && (
        <RowBar bar={bar} rows={lines.length} onGo={keys.goToRow} onKeyDown={keys.onToolKey} onClose={keys.close} />
      )}
      {bar && bar.kind !== "row" && <FindBar bar={bar} find={find} onKeyDown={keys.onToolKey} onClose={keys.close} />}
      <div className={`editor${isPlain ? " editor--plain" : ""}${wrapLines ? " editor--wrapped" : ""}`}>
        {!isPlain && (
          <ol
            className={`file-view__text editor__look${wrapLines ? " file-view__text--wrapped" : ""}`}
            aria-hidden="true"
            ref={look}
          >
            {numbered(lines).map(({ key, line }) => (
              <Line key={key} text={line} tokens={colours[key]} />
            ))}
          </ol>
        )}
        <textarea
          ref={field}
          className="editor__text"
          aria-label={t().files.textOf(tab.title)}
          value={text}
          wrap={wrapLines ? "soft" : "off"}
          spellCheck={false}
          autoComplete="off"
          onChange={(event) => onChange(event.target.value)}
          {...keys.field}
        />
      </div>
    </>
  );
}
