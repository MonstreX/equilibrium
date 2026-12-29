import { LOOKS, type Section, SIZES } from "@shared/sections";
import { t } from "@shared/texts";
import { onLinux } from "../host";
import { FontField, type Item, type ItemId, NumberField } from "./controls";
import { nameOf } from "./words";

/** The first one is what is shown without a choice, see `uiFont` and `monoFont` among the defaults. */
const FONTS = onLinux()
  ? {
      ui: ["system-ui", "Adwaita Sans", "Cantarell", "Ubuntu", "Noto Sans", "DejaVu Sans"],
      mono: ["monospace", "Adwaita Mono", "JetBrains Mono", "Fira Code", "Ubuntu Mono", "DejaVu Sans Mono"],
    }
  : {
      ui: ["Segoe UI Variable Text", "Segoe UI", "Arial", "Calibri", "Tahoma", "Verdana"],
      mono: ["Cascadia Mono", "Cascadia Code", "Consolas", "JetBrains Mono", "Fira Code", "Courier New"],
    };

/** What a field for a font says while none is chosen. */
function usualFont(section: Section, fonts: string[]): string {
  if (section === "chat") return t().settings.look.asInterface;
  return section === "terminal" ? t().settings.look.asCode : fonts[0];
}

function SectionLook({ id, section, label }: { id: string; section: Section; label: string }) {
  const { font, size } = LOOKS[section];
  const { look } = t().settings;
  const fonts = section === "terminal" || section === "editor" ? FONTS.mono : FONTS.ui;
  return (
    <div className="setting__look">
      <FontField id={id} name={font} fonts={fonts} usual={usualFont(section, fonts)} label={`${label}: ${look.font}`} />
      <NumberField name={size} range={{ ...SIZES, step: 1 }} label={`${label}: ${look.size}`} />
    </div>
  );
}

/** The font and the size of a section, in one line. */
export const sectionLook = (id: ItemId, section: Section): Item => ({
  id,
  names: Object.values(LOOKS[section]),
  draw: (field) => <SectionLook id={field} section={section} label={nameOf(id)} />,
  words: () => Object.values(t().settings.look),
});
