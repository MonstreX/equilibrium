import type { BrowserWindow } from "electron";
import { type Badge, desktop } from "./desktop";

/** The button of the window in the taskbar: a sign on its icon, and flashing when an agent asks. */
export class Taskbar {
  private badge: Badge = null;

  constructor(private readonly window: () => BrowserWindow | undefined) {}

  setBadge(badge: Badge): void {
    this.badge = badge;
    this.draw();
  }

  private draw(): void {
    const window = this.window();
    if (window) desktop.showBadge(window, this.badge);
  }

  flash(): void {
    this.window()?.flashFrame(true);
  }

  /**
   * Windows forgets a sign that comes before the button is there, and makes a new button after a failure of the
   * Explorer. It says neither to Electron, so the sign is set again when the user goes elsewhere and may look at it.
   */
  follow(window: BrowserWindow): void {
    window.on("show", () => this.draw());
    window.on("blur", () => this.draw());
    window.on("focus", () => window.flashFrame(false));
  }
}
