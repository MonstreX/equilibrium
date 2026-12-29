import type { Settings } from "@shared/types";
import { greyFolder, openFolder } from "./folders";
import { typeOfFile, typeOfFolder } from "./types";

export type IconSet = Exclude<Settings["fileIcons"], "none">;
/** Folders are shown open or closed. */
export type Folder = "open" | "closed";

const ICONS = "../../../resources/icons";
const FILES = import.meta.glob<string>("../../../resources/icons/*/*.svg", {
  eager: true,
  import: "default",
  query: "?url",
});

/** The square of the icons for TypeScript and JavaScript, with other letters. */
function drawn(badge: string): string {
  const cut = badge.lastIndexOf("#");
  const [letters, color] = [badge.slice(0, cut), badge.slice(cut)];
  const size = letters.length > 2 ? 5.8 : 7.6;
  const text = `<text x="8" y="12" text-anchor="middle" font-family="Segoe UI,Arial,sans-serif" font-weight="600" font-size="${size}" fill="#fff">${letters}</text>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><rect x="2" y="2" width="12" height="12" rx="2" fill="${color}"/>${text}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** Address of an icon. Some have a second form for the other kind of theme. */
function addressOf(folder: "jetbrains" | "material", name: string, variant: string): string | undefined {
  return FILES[`${ICONS}/${folder}/${name}${variant}.svg`] ?? FILES[`${ICONS}/${folder}/${name}.svg`];
}

export function iconOf(set: IconSet, dark: boolean, name: string, folder?: Folder): string | undefined {
  const { jetbrains, material } = folder ? typeOfFolder(name) : typeOfFile(name);
  if (set === "material")
    return addressOf("material", folder === "open" ? `${material}-open` : material, dark ? "" : "_light");
  if (jetbrains.includes("#")) return drawn(jetbrains);
  if (folder && set === "mono") return greyFolder(jetbrains, folder === "open", dark);
  if (folder === "open") return openFolder(jetbrains, dark);
  return addressOf("jetbrains", jetbrains, dark ? "_dark" : "");
}
