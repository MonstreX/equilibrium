import { CHAT_LOOK_NAMES } from "@shared/chat-look";
import { DEFAULT_SETTINGS, findTheme } from "@shared/defaults";
import { chatFontOf, terminalFontOf } from "@shared/sections";
import type { Settings, Theme } from "@shared/types";
import type { ITheme } from "@xterm/xterm";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useSettings } from "./state";

const systemDark = window.matchMedia("(prefers-color-scheme: dark)");

function onSystemChange(listener: () => void): () => void {
  systemDark.addEventListener("change", listener);
  return () => systemDark.removeEventListener("change", listener);
}

export function useTheme(): Theme {
  const settings = useSettings();
  const dark = useSyncExternalStore(onSystemChange, () => systemDark.matches);
  return useMemo(() => findTheme(settings, dark), [settings, dark]);
}

const GENERIC = ["system-ui", "sans-serif", "serif", "monospace"];

/** The fonts the user has named and, for the case that they are not installed, the usual ones. */
export function fontStack(fonts: string, usual: string): string {
  const names = `${fonts},${usual}`.split(",").map((name) => name.replace(/["'\\;{}]/g, "").trim());
  return [...new Set(names)]
    .filter(Boolean)
    .map((name) => (GENERIC.includes(name) ? name : `"${name}"`))
    .join(", ");
}

/** Passes the theme, the fonts and the sizes to the style sheets. */
export function useDocumentStyle(theme: Theme, settings: Settings): void {
  useEffect(() => {
    const { style, dataset } = document.documentElement;
    // As `data-chat-mine`, see chat-look.css.
    for (const name of CHAT_LOOK_NAMES) dataset[name] = settings[name];
    style.setProperty("--chat-width", String(settings.chatWidth));
    const { ansi, ...colors } = theme.colors;
    for (const [name, value] of Object.entries(colors)) style.setProperty(`--color-${name}`, value);
    style.setProperty("--color-danger", ansi[1]);
    style.setProperty("--color-success", ansi[2]);
    style.setProperty("--color-warning", ansi[3]);
    style.setProperty("--font-interface", fontStack(settings.uiFont, DEFAULT_SETTINGS.uiFont));
    style.setProperty("--font-mono", fontStack(settings.monoFont, DEFAULT_SETTINGS.monoFont));
    style.setProperty("--mono-size", `${settings.monoFontSize}px`);
    style.fontSize = `${settings.uiFontSize}px`;
    style.setProperty("--font-chat", fontStack(chatFontOf(settings), DEFAULT_SETTINGS.uiFont));
    style.setProperty("--rem-chat", `${settings.chatFontSize}px`);
    style.setProperty("--font-terminal", fontStack(terminalFontOf(settings), DEFAULT_SETTINGS.monoFont));
    style.setProperty("--rem-terminal", `${settings.terminalFontSize}px`);
    style.colorScheme = theme.dark ? "dark" : "light";
  }, [theme, settings]);
}

const ANSI_NAMES = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"] as const;
const BRIGHT_NAMES = [
  "brightBlack",
  "brightRed",
  "brightGreen",
  "brightYellow",
  "brightBlue",
  "brightMagenta",
  "brightCyan",
  "brightWhite",
] as const;

export function terminalTheme({ colors }: Theme): ITheme {
  return {
    background: colors.background,
    foreground: colors.text,
    cursor: colors.cursor,
    cursorAccent: colors.background,
    selectionBackground: colors.selection,
    ...Object.fromEntries([...ANSI_NAMES, ...BRIGHT_NAMES].map((name, index) => [name, colors.ansi[index]])),
  };
}
