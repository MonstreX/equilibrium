import { app, powerMonitor } from "electron";
import type { Desktop } from "./contract";

export const linux: Desktop = {
  icon: "equilibrium.png",
  // Not on Wayland.
  tellsFirstPicture: false,
  // By this name the desktop finds the file with the icon and the name of the app for its windows and notifications.
  introduce: (name, isPackaged) => {
    if (isPackaged) app.setDesktopName(`${name.toLowerCase()}.desktop`);
  },
  // No desktop of Linux has them in common.
  showBadge: () => undefined,
  // The app starts itself here (ADR-0018).
  prepareStart: () => undefined,
  leadShortcuts: () => undefined,
  followEnd: (window, events) => {
    // Nobody asks beforehand here: whoever wants to refuse the end has to stop it before.
    powerMonitor.on("shutdown", events.ending);
    window.once("closed", () => powerMonitor.off("shutdown", events.ending));
  },
};
