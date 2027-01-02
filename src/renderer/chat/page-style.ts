import { DEFAULT_SETTINGS } from "@shared/defaults";
import { PAGE_HEIGHT } from "@shared/pictures";
import { chatFontOf } from "@shared/sections";
import type { Settings, Theme } from "@shared/types";
import { useMemo } from "react";
import { useSettings } from "../state";
import { fontStack, useTheme } from "../theme";

/** What of the theme and the settings a page depends on. */
type PageTheme = Pick<Theme, "dark" | "colors">;
type PageFont = Pick<Settings, "chatFont" | "uiFont" | "chatFontSize">;

/** Stays the same until something in it changes. The state of the app is a new copy with everything that happens. */
export function usePageLook(): { theme: PageTheme; settings: PageFont } {
  const { dark, colors } = useTheme();
  const { chatFont, uiFont, chatFontSize } = useSettings();
  const look = JSON.stringify({ theme: { dark, colors }, settings: { chatFont, uiFont, chatFontSize } });
  return useMemo(() => JSON.parse(look), [look]);
}

export function pageHeight(wished: unknown): number {
  const height = typeof wished === "number" && Number.isFinite(wished) ? wished : PAGE_HEIGHT.usual;
  return Math.min(PAGE_HEIGHT.most, Math.max(PAGE_HEIGHT.least, Math.round(height)));
}

/** The page of an agent in the colours of the chat. A whole document keeps its own start: a second one is ignored. */
export function pageIn(html: string, { dark, colors }: PageTheme, settings: PageFont): string {
  const { ansi, background, surface, text, accent } = colors;
  const mixed = (share: number) => `color-mix(in oklab, var(--text) ${share}%, var(--background))`;
  const all = {
    ...{ background, surface, text, accent, muted: mixed(68), border: mixed(16) },
    ...{ danger: ansi[1], success: ansi[2], warning: ansi[3] },
  };
  const variables = Object.entries(all).map(([name, value]) => `--${name}:${value};`);
  const font = fontStack(chatFontOf(settings), DEFAULT_SETTINGS.uiFont);
  const style = [
    `:root{color-scheme:${dark ? "dark" : "light"};${variables.join("")}}`,
    "body{margin:12px;background:var(--background);color:var(--text);",
    `font:${settings.chatFontSize}px/1.5 ${font}}`,
  ];
  return `<!doctype html><style>${style.join("")}</style>${html}`;
}
