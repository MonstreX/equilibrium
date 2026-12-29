import type { ThemeColors } from "@shared/types";
import type { IBuffer, IBufferCell, IBufferLine } from "@xterm/xterm";
import type { CSSProperties } from "react";

/** A piece of terminal output with one look. */
export interface Run {
  text: string;
  style: CSSProperties;
}

const CUBE = [0, 95, 135, 175, 215, 255];

const rgb = (red: number, green: number, blue: number) => `rgb(${red} ${green} ${blue})`;

/** Colours 0–15 are those of the theme, the others the common 256 ones. */
export function paletteColor(index: number, colors: ThemeColors): string {
  if (index < 16) return colors.ansi[index];
  if (index >= 232) {
    const gray = 8 + (index - 232) * 10;
    return rgb(gray, gray, gray);
  }
  const place = index - 16;
  return rgb(CUBE[Math.floor(place / 36)], CUBE[Math.floor(place / 6) % 6], CUBE[place % 6]);
}

const direct = (color: number) => rgb(color >> 16, (color >> 8) & 255, color & 255);

function foreground(cell: IBufferCell, colors: ThemeColors): string | undefined {
  if (cell.isFgRGB()) return direct(cell.getFgColor());
  if (!cell.isFgPalette()) return undefined;
  const index = cell.getFgColor();
  // As the terminal itself does it.
  return paletteColor(cell.isBold() && index < 8 ? index + 8 : index, colors);
}

function background(cell: IBufferCell, colors: ThemeColors): string | undefined {
  if (cell.isBgRGB()) return direct(cell.getBgColor());
  return cell.isBgPalette() ? paletteColor(cell.getBgColor(), colors) : undefined;
}

function styleOf(cell: IBufferCell, colors: ThemeColors): CSSProperties {
  const [front, back] = [foreground(cell, colors), background(cell, colors)];
  const style: CSSProperties = cell.isInverse()
    ? { color: back ?? colors.background, backgroundColor: front ?? colors.text }
    : { ...(front ? { color: front } : {}), ...(back ? { backgroundColor: back } : {}) };
  if (cell.isBold()) style.fontWeight = "bold";
  if (cell.isItalic()) style.fontStyle = "italic";
  if (cell.isDim()) style.opacity = 0.5;
  if (cell.isUnderline()) style.textDecoration = "underline";
  return style;
}

/** The cells of a line up to `end`, joined where they look the same. */
export function readRuns(line: IBufferLine, end: number, colors: ThemeColors): Run[] {
  const runs: Run[] = [];
  let look = "";
  for (let x = 0; x < Math.min(end, line.length); x++) {
    const cell = line.getCell(x);
    // The second half of a wide character.
    if (!cell || cell.getWidth() === 0) continue;
    const style = styleOf(cell, colors);
    const text = cell.getChars() || " ";
    const key = JSON.stringify(style);
    const last = runs.at(-1);
    if (last && key === look) last.text += text;
    else runs.push({ text, style });
    look = key;
  }
  return runs;
}

export const isBlank = (runs: Run[]) =>
  runs.every(({ text, style }) => !text.trim() && style.backgroundColor === undefined);

/** Lines `from`–`to` as text; a line that goes on in the next row stays one line. `to` counts up to column `end`. */
export function textBetween(buffer: IBuffer, from: number, to: number, end: number): string {
  let text = "";
  for (let y = from; y <= to; y++) {
    const line = buffer.getLine(y);
    if (!line) break;
    if (y > from && !line.isWrapped) text += "\n";
    const goesOn = buffer.getLine(y + 1)?.isWrapped === true && y < to;
    text += line.translateToString(!goesOn, 0, y === to ? end : undefined);
  }
  return text.trimEnd();
}
