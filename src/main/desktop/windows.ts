import { join } from "node:path";
import { app, nativeImage, shell } from "electron";
import type { Desktop } from "./contract";
import { leadShortcuts, leaveColors, starterOf } from "./windows-start";

/** Where the shortcuts of an app are: the Start menu and the buttons that the user has pinned to the taskbar. */
const PLACES = [
  ["Microsoft", "Windows", "Start Menu", "Programs"],
  ["Microsoft", "Internet Explorer", "Quick Launch", "User Pinned", "TaskBar"],
];

export const windows: Desktop = {
  icon: "equilibrium.ico",
  tellsFirstPicture: true,
  // Windows shows notifications only of programs with a name. The shortcut of the installed app has the same one.
  introduce: (name, isPackaged) => app.setAppUserModelId(isPackaged ? name : process.execPath),
  showBadge: (window, badge) =>
    window.setOverlayIcon(badge && nativeImage.createFromDataURL(badge.picture), badge?.words ?? ""),
  followEnd: (window, events) => {
    window.on("query-session-end", events.mayEnd);
    window.on("session-end", events.ending);
  },
  prepareStart: (dataDir, colors) => {
    if (starterOf(process.execPath)) leaveColors(dataDir, colors);
  },
  leadShortcuts: () => {
    const starter = starterOf(process.execPath);
    if (!starter) return;
    const places = PLACES.map((place) => () => join(app.getPath("appData"), ...place));
    leadShortcuts([() => app.getPath("desktop"), ...places], process.execPath, starter, shell);
  },
};
