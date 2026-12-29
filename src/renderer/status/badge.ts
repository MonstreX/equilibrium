import { agentOf } from "@shared/accounts";
import { t } from "@shared/texts";
import type { AppState, TabState } from "@shared/types";
import { send, useView } from "../state";
import { useFinished } from "./finished";

export interface Badge {
  state: "attention" | "finished";
  /** So many agents are in this state. */
  count: number;
}

interface States {
  app: AppState | null;
  tabStates: Record<string, TabState>;
}

/** What the icon in the taskbar has to say of all projects: only what wants the user, as that sign should rarely change. */
export function badgeOf({ app, tabStates }: States, finished: string[]): Badge | null {
  if (!app?.settings.taskbarBadge) return null;
  const agents = app.tabs.filter((tab) => agentOf(tab)).map(({ id }) => id);
  const waiting = agents.filter((id) => tabStates[id] === "attention").length;
  if (waiting > 0) return { state: "attention", count: waiting };
  const unread = agents.filter((id) => finished.includes(id)).length;
  return unread > 0 ? { state: "finished", count: unread } : null;
}

/** Windows shows 16 pixels, and twice as many on a dense screen. */
const SIZE = 32;
/** The taskbar has its own colours, whatever the theme of the app is. */
const COLOURS = { attention: ["#f5b82e", "#1c1a16"], finished: ["#1f8a4c", "#ffffff"] };

function pictureOf({ state, count }: Badge): string {
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const pen = canvas.getContext("2d");
  if (!pen) throw new Error("No canvas");
  const [ground, ink] = COLOURS[state];
  pen.fillStyle = ground;
  pen.arc(SIZE / 2, SIZE / 2, SIZE / 2, 0, 2 * Math.PI);
  pen.fill();
  const text = count > 9 ? "9+" : String(count);
  pen.fillStyle = ink;
  pen.font = `700 ${text.length > 1 ? 18 : 24}px "Segoe UI", sans-serif`;
  pen.textAlign = "center";
  // The middle of the digits themselves: that of the line would put them too low.
  const { actualBoundingBoxAscent: above, actualBoundingBoxDescent: below } = pen.measureText(text);
  pen.fillText(text, SIZE / 2, SIZE / 2 + (above - below) / 2);
  return canvas.toDataURL("image/png");
}

/** Keeps the sign on the icon in the taskbar. A new page begins with none, whatever the last one has left there. */
export function connectBadge(): void {
  let shown: string | undefined;
  const follow = () => {
    const badge = badgeOf(useView.getState(), useFinished.getState().tabs);
    const words = badge ? t().project.signs[badge.state](badge.count) : "";
    if (words === shown) return;
    shown = words;
    send("setBadge", badge && { picture: pictureOf(badge), words });
  };
  useView.subscribe(follow);
  useFinished.subscribe(follow);
  follow();
}
