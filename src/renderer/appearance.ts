import { t } from "@shared/texts";
import { readTheme, recoloured, themeText, withoutTheme, withTheme } from "@shared/themes";
import type { Theme, ThemeColors } from "@shared/types";
import { changeSettings, useView } from "./state";

const FILE_LIMIT = 100_000;

const ownThemes = (): Theme[] => useView.getState().app?.settings.customThemes ?? [];

/** Saves an own theme and shows the app in it. */
export function keepTheme(theme: Theme): void {
  changeSettings({ customThemes: withTheme(ownThemes(), theme), theme: theme.id });
}

export function recolour(theme: Theme, colors: Partial<ThemeColors>): void {
  keepTheme(recoloured(theme, colors, ownThemes(), crypto.randomUUID()));
}

export function removeTheme(theme: Theme): void {
  changeSettings(withoutTheme(ownThemes(), theme));
}

/** Electron asks for the place of the file. */
export function saveThemeFile(theme: Theme): void {
  const url = URL.createObjectURL(new Blob([themeText(theme)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${theme.name.replace(/[\\/:*?"<>|]/g, "_")}.json`;
  link.click();
  // The file is read only after the place is chosen, so the text stays until the page is closed: it is small.
}

export async function loadThemeFile(file: File): Promise<void> {
  if (file.size > FILE_LIMIT) throw new Error(t().appearance.fileTooLarge);
  keepTheme(readTheme(await file.text(), ownThemes(), crypto.randomUUID()));
}
