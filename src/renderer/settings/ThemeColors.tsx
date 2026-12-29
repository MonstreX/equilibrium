import { t } from "@shared/texts";
import { builtIn, type PlainColor, restored } from "@shared/themes";
import type { Theme } from "@shared/types";
import type { ChangeEvent } from "react";
import { keepTheme, loadThemeFile, recolour, removeTheme, saveThemeFile } from "../appearance";
import { FileButton } from "../components/FileButton";
import { IconButton } from "../components/IconButton";
import { ask, showError } from "../state";
import { useTheme } from "../theme";

const PLAIN: PlainColor[] = ["background", "surface", "text", "accent", "selection", "cursor"];

export const colorWords = (): string[] => [...Object.values(t().appearance.plain), ...t().appearance.ansi];

/** The colours of the theme the app is shown in, and its file. */
export function ThemeColors() {
  const theme = useTheme();
  return (
    <div className="setting__group">
      {!builtIn(theme.id) && <OwnTheme key={theme.id} theme={theme} />}
      <Colors theme={theme} />
      <div className="form__line">
        <button type="button" className="button" onClick={() => saveThemeFile(theme)}>
          {t().appearance.toFile}
        </button>
        <FileButton
          text={t().appearance.fromFile}
          label={t().appearance.file}
          accept=".json"
          onFile={(file) => loadThemeFile(file).catch(showError)}
        />
      </div>
    </div>
  );
}

function OwnTheme({ theme }: { theme: Theme }) {
  const original = restored(theme);
  const rename = (event: ChangeEvent<HTMLInputElement>) => {
    const name = event.target.value.trim();
    if (name) keepTheme({ ...theme, name });
  };
  const remove = async () => {
    const agreed = await ask({
      title: t().appearance.deleteTitle(theme.name),
      text: t().appearance.deleteText,
      action: t().words.delete,
    });
    if (agreed) removeTheme(theme);
  };
  return (
    <>
      <label className="form__row">
        {t().appearance.name}
        <input className="field" defaultValue={theme.name} maxLength={60} onChange={rename} />
      </label>
      <div className="form__line">
        {original && <IconButton icon="undo" label={t().appearance.restore} onClick={() => keepTheme(original)} />}
        <IconButton icon="trash" label={t().appearance.delete} onClick={() => remove().catch(showError)} />
      </div>
    </>
  );
}

function Colors({ theme }: { theme: Theme }) {
  const { ansi } = theme.colors;
  const changeAnsi = (index: number, value: string) => recolour(theme, { ansi: ansi.with(index, value) });
  return (
    <>
      <fieldset className="form__group color-list">
        <legend>{t().appearance.colors}</legend>
        {PLAIN.map((name) => (
          <ColorField
            key={name}
            label={t().appearance.plain[name]}
            value={theme.colors[name]}
            onChange={(value) => recolour(theme, { [name]: value })}
          />
        ))}
      </fieldset>
      <fieldset className="form__group color-list">
        <legend>{t().appearance.terminalColors}</legend>
        {t().appearance.ansi.map((label, index) => (
          <ColorField key={label} label={label} value={ansi[index]} onChange={(value) => changeAnsi(index, value)} />
        ))}
      </fieldset>
    </>
  );
}

function ColorField({ label, value, onChange }: { label: string; value: string; onChange(value: string): void }) {
  return (
    <label className="form__check">
      <input type="color" className="color-field" value={value} onChange={(event) => onChange(event.target.value)} />
      {label}
    </label>
  );
}
