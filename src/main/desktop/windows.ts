import { app, nativeImage } from "electron";
import type { Desktop } from "./contract";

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
};
