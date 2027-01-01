import { t } from "@shared/texts";
import { changeSettings, useSettings } from "../state";

const PLACES = [
  { name: "usageOnIcons", place: "icons" },
  { name: "usageInProjects", place: "projects" },
  { name: "usageInTabs", place: "tabs" },
  { name: "usageInChat", place: "chat" },
] as const;

export const USAGE_NAMES = PLACES.map(({ name }) => name);
export const usageWords = (): string[] => PLACES.map(({ place }) => t().settings.usageIn[place]);

/** Where the bars of limits and context are shown. The choice of an account always has them. */
export function UsagePlaces() {
  const settings = useSettings();
  return (
    <fieldset className="setting__group" aria-label={t().settings.items.usage}>
      {PLACES.map(({ name, place }) => (
        <label key={name} className="form__check">
          <input
            type="checkbox"
            checked={settings[name]}
            onChange={({ target }) => changeSettings({ [name]: target.checked })}
          />
          {t().settings.usageIn[place]}
        </label>
      ))}
    </fieldset>
  );
}
