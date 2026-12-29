import { THEMES } from "./defaults";
import { t } from "./texts";
import type { Settings, Theme, ThemeColors } from "./types";

const COLOR = /^#[0-9a-f]{6}$/i;
const PLAIN = ["background", "surface", "text", "accent", "selection", "cursor"] as const;
const ANSI_COUNT = 16;
const NAME_LIMIT = 60;

export type PlainColor = (typeof PLAIN)[number];

export const builtIn = (id: string | undefined): Theme | undefined => THEMES.find((theme) => theme.id === id);

/** By the brightness the eye sees: green counts most and blue least. */
export function isDark(color: string): boolean {
  const [red, green, blue] = [1, 3, 5].map((start) => Number.parseInt(color.slice(start, start + 2), 16));
  return 0.299 * red + 0.587 * green + 0.114 * blue < 128;
}

const syntaxFor = (dark: boolean): string => (THEMES.find((theme) => theme.dark === dark) ?? THEMES[0]).syntax;

function freeName(name: string, taken: Theme[]): string {
  const names = new Set([...THEMES, ...taken].map((theme) => theme.name));
  let free = name;
  for (let number = 2; names.has(free); number++) free = `${name} ${number}`;
  return free;
}

/** The theme with other colours. A built-in one stays as it is, and the result is a copy with the new id. */
export function recoloured(theme: Theme, colors: Partial<ThemeColors>, own: Theme[], id: string): Theme {
  const all = { ...theme.colors, ...colors };
  const dark = isDark(all.background);
  const changed = { ...theme, colors: all, dark, syntax: dark === theme.dark ? theme.syntax : syntaxFor(dark) };
  if (!builtIn(theme.id)) return changed;
  return { ...changed, id, name: freeName(t().themes.own(theme.name), own), basedOn: theme.id };
}

/** The own theme with the colours of the one it was made from; `null` if that is not known. */
export function restored(theme: Theme): Theme | null {
  const base = builtIn(theme.basedOn);
  return base ? { ...theme, colors: base.colors, dark: base.dark, syntax: base.syntax } : null;
}

export function withTheme(own: Theme[], theme: Theme): Theme[] {
  const known = own.some(({ id }) => id === theme.id);
  return known ? own.map((one) => (one.id === theme.id ? theme : one)) : [...own, theme];
}

/** What is left without this theme, and the theme that takes its place. */
export function withoutTheme(own: Theme[], theme: Theme): Pick<Settings, "customThemes" | "theme"> {
  const next = builtIn(theme.basedOn) ?? THEMES[0];
  return { customThemes: own.filter(({ id }) => id !== theme.id), theme: next.id };
}

/** The text of a theme file. The id is that of this installation, so it stays here. */
export function themeText({ name, basedOn, colors }: Theme): string {
  return `${JSON.stringify({ name, basedOn, colors }, null, 2)}\n`;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isColor = (value: unknown): value is string => typeof value === "string" && COLOR.test(value);

function parse(text: string): unknown {
  try {
    // Editors of Windows may put a mark at the beginning.
    return JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error(t().themes.notJson);
  }
}

function readColors(value: unknown): ThemeColors {
  if (!isRecord(value)) throw new Error(t().themes.noColors);
  const wrong = PLAIN.filter((name) => !isColor(value[name]));
  if (wrong.length > 0) throw new Error(t().themes.wrongColors(wrong.join(", ")));
  const { ansi } = value;
  if (!Array.isArray(ansi) || ansi.length !== ANSI_COUNT || !ansi.every(isColor)) {
    throw new Error(t().themes.wrongAnsi(ANSI_COUNT));
  }
  const plain = Object.fromEntries(PLAIN.map((name) => [name, value[name]])) as Record<PlainColor, string>;
  return { ...plain, ansi };
}

/** The theme of a file. Fails with a message for the user if the file is not one; anything unknown in it is left out. */
export function readTheme(text: string, own: Theme[], id: string): Theme {
  const value = parse(text);
  if (!isRecord(value)) throw new Error(t().themes.notTheme);
  const colors = readColors(value.colors);
  const name = typeof value.name === "string" ? value.name.trim().slice(0, NAME_LIMIT) : "";
  const base = typeof value.basedOn === "string" ? builtIn(value.basedOn) : undefined;
  const dark = isDark(colors.background);
  return {
    id,
    name: freeName(name || t().themes.fromFile, own),
    dark,
    syntax: base && base.dark === dark ? base.syntax : syntaxFor(dark),
    colors,
    ...(base ? { basedOn: base.id } : {}),
  };
}
