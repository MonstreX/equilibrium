import type { FileContent } from "@shared/api";
import { useEffect, useState } from "react";
import { create } from "zustand";
import { languageOf } from "../code/language";
import { caretOf } from "../files/caret";

export interface Caret {
  row: number;
  column: number;
  /** Number of selected characters. */
  selected: number;
}

interface Facts {
  /** How the lines of the shown file end; nothing for a file of one line and for what is no text. */
  lineEnds: "LF" | "CRLF" | "CRLF + LF" | null;
  isUtf8: boolean;
  caret: Caret | null;
}

const NO_TEXT = { lineEnds: null, isUtf8: false };

/** What the status bar says about the file on the screen. */
export const useFacts = create<Facts>(() => ({ ...NO_TEXT, caret: null }));

export function lineEndsOf(text: string): Facts["lineEnds"] {
  const all = text.split("\n").length - 1;
  const windows = text.split("\r\n").length - 1;
  if (all === 0) return null;
  if (windows === 0) return "LF";
  return windows === all ? "CRLF" : "CRLF + LF";
}

/** Rows and columns are counted from one, as in every editor. */
export function caretIn(text: string, from: number, to: number, place: number): Caret {
  const before = text.slice(0, place);
  return {
    row: before.split("\n").length,
    column: place - before.lastIndexOf("\n"),
    selected: to - from,
  };
}

export function useFileFacts(content: FileContent | null): void {
  useEffect(() => {
    if (content?.kind !== "text") return;
    // A file that cannot be edited may be a text in another encoding.
    useFacts.setState({ lineEnds: lineEndsOf(content.text ?? ""), isUtf8: content.editable === true });
    return () => useFacts.setState(NO_TEXT);
  }, [content]);
}

/** Follows the caret of the editor. */
export function useCaretFacts(getField: () => HTMLTextAreaElement | undefined): void {
  useEffect(() => {
    const field = getField();
    if (!field) return;
    const tell = () => {
      const { value, selectionStart, selectionEnd } = field;
      useFacts.setState({ caret: caretIn(value, selectionStart, selectionEnd, caretOf(field)) });
    };
    tell();
    field.addEventListener("selectionchange", tell);
    return () => {
      field.removeEventListener("selectionchange", tell);
      useFacts.setState({ caret: null });
    };
  }, [getField]);
}

/** The usual name of a language, for example `TypeScript` for `ts`. */
export function useLanguageName(path: string): string | undefined {
  const [known, setKnown] = useState<{ path: string; name?: string }>();
  useEffect(() => {
    let current = true;
    const language = languageOf(path);
    import("shiki").then(
      ({ bundledLanguagesInfo }) => {
        const info = bundledLanguagesInfo.find(
          ({ id, aliases }) => id === language || aliases?.includes(`${language}`),
        );
        if (current) setKnown({ path, name: info?.name });
      },
      (error) => console.warn("The language of the file is not named", error),
    );
    return () => {
      current = false;
    };
  }, [path]);
  return known?.path === path ? known.name : undefined;
}
