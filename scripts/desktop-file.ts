import { dirname, join } from "node:path";

/** The rules of the file: quotes around the path, and signs in it that mean something there are escaped. */
function quoted(path: string): string {
  const escaped = path.replace(/(["`$\\])/g, "\\$1");
  return `"${escaped.replaceAll("\\", "\\\\").replaceAll("%", "%%")}"`;
}

/** The app calls itself by the name of this file, see `src/main/desktop/linux.ts`: so its windows get the icon. */
export const idOf = (name: string): string => name.toLowerCase();

/** What the menu of a desktop of Linux knows of the app. */
export function desktopFile(name: string, program: string): string {
  const icon = join(dirname(program), "resources", "app", "resources", "logo", "equilibrium.png");
  return [
    "[Desktop Entry]",
    "Type=Application",
    `Name=${name}`,
    "Comment=Projects, terminals, agent chats and a browser",
    `Exec=${quoted(program)}`,
    `Icon=${icon}`,
    "Terminal=false",
    "Categories=Development;",
    `StartupWMClass=${idOf(name)}`,
    "",
  ].join("\n");
}
