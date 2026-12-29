import { type Part as Place, partsOf } from "@shared/arrangement";
import { t } from "@shared/texts";
import { AboutButton } from "../about/AboutButton";
import { Icon } from "../icons/Icon";
import { useSettings, useView } from "../state";
import { Part } from "../status/Part";

const open = () => useView.setState({ settingsPage: "general" });
const hint = () => `${t().settings.title} (Ctrl+,)`;

/**
 * The part of the window that reaches its lower left corner. The settings are always there, as in VS Code, however the
 * panels are arranged and whichever of them are hidden.
 */
export function useCorner(): Place | undefined {
  const { arrangement, leftHidden, rightHidden } = useSettings();
  const hasFiles = useView(({ app }) => !!app?.activeProjectId);
  const seen = { projects: !leftHidden, main: true, files: !rightHidden && hasFiles };
  return partsOf(arrangement).find((part) => seen[part]);
}

/** The last line of a panel, if it stands at the left. */
export function SettingsLine({ place }: { place: Place }) {
  if (useCorner() !== place) return null;
  return (
    <div className="settings-line">
      <button type="button" className="settings-line__button" title={hint()} onClick={open}>
        <Icon name="settings" />
        {t().settings.title}
      </button>
      <AboutButton className="settings-line__button" />
    </div>
  );
}

/** Only the signs, for the status bar. */
export function SettingsSign() {
  if (useCorner() !== "main") return null;
  return (
    <>
      <Part hint={hint()} onClick={open}>
        <Icon name="settings" />
      </Part>
      <AboutButton className="status-bar__part" />
    </>
  );
}
