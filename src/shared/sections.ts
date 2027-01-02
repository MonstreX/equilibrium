import { DEFAULT_SETTINGS } from "./defaults";
import type { Settings } from "./types";

/** The parts of the window with a font and a size of their own. The panels at the sides belong to the interface. */
export const SECTIONS = ["interface", "chat", "terminal", "editor"] as const;
export type Section = (typeof SECTIONS)[number];

export interface Look {
  font: "uiFont" | "chatFont" | "terminalFont" | "monoFont";
  size: "uiFontSize" | "chatFontSize" | "terminalFontSize" | "monoFontSize";
}

/** The settings of every section. */
export const LOOKS: Record<Section, Look> = {
  interface: { font: "uiFont", size: "uiFontSize" },
  chat: { font: "chatFont", size: "chatFontSize" },
  terminal: { font: "terminalFont", size: "terminalFontSize" },
  editor: { font: "monoFont", size: "monoFontSize" },
};

/** Height of the text in pixels. */
export const SIZES = { min: 6, max: 100 };

const within = (size: number) => Math.min(SIZES.max, Math.max(SIZES.min, Math.round(size)));

/** The font of a chat is that of the interface and the font of a terminal that of the code until one is chosen. */
export const chatFontOf = ({ chatFont, uiFont }: Pick<Settings, "chatFont" | "uiFont">): string => chatFont || uiFont;
export const terminalFontOf = ({ terminalFont, monoFont }: Settings): string => terminalFont || monoFont;

/** One step larger or smaller, or with 0 back to the usual size. */
export function resized(settings: Settings, section: Section, direction: 1 | -1 | 0): Partial<Settings> {
  const { size } = LOOKS[section];
  return { [size]: direction === 0 ? DEFAULT_SETTINGS[size] : within(settings[size] + direction) };
}

/**
 * Until 27.12.2026 there was a zoom for the whole window, one size for the interface with the chats and one for the
 * terminals with all code. A chat has one size for its text and its code, so it takes the larger of the two.
 */
export function withoutZoom({ zoom = 1, ...settings }: Partial<Settings> & { zoom?: number }): Partial<Settings> {
  if (settings.chatFontSize !== undefined) return settings;
  const { uiFontSize = DEFAULT_SETTINGS.uiFontSize, monoFontSize = DEFAULT_SETTINGS.monoFontSize } = settings;
  const text = within(uiFontSize * zoom);
  const code = within(monoFontSize * zoom);
  const chatFontSize = Math.max(text, code);
  return { ...settings, uiFontSize: text, chatFontSize, monoFontSize: code, terminalFontSize: code };
}
