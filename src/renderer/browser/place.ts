import type { Rect } from "@shared/api";
import { type RefObject, useEffect } from "react";
import { send } from "../state";

type Edges = Pick<DOMRect, "left" | "top" | "right" | "bottom">;

function overlaps(a: Edges, b: Edges): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

/** Messages of the app: they stay above the page, which gets the room below or above them meanwhile. */
const MESSAGES = ".toast, .notice--shown";

/** The part of the place that is free of messages. */
export function freeOf(place: Edges, messages: Edges[]): Edges {
  let { top, bottom } = place;
  for (const message of messages.filter((one) => overlaps(one, place))) {
    const isAbove = message.top + message.bottom < place.top + place.bottom;
    if (isAbove) top = Math.max(top, message.bottom);
    else bottom = Math.min(bottom, message.top);
  }
  return { left: place.left, right: place.right, top, bottom: Math.max(top, bottom) };
}

/** Place of the page, or `null` while a menu or a dialog needs it: the page is always above the interface. */
function measure(place: HTMLElement): Rect | null {
  const rect = place.getBoundingClientRect();
  // A panel that is being moved goes over the page.
  if (document.querySelector("dialog[open], .workspace[data-sorting]")) return null;
  // The narrow panel with the projects opens over the page, too.
  const menus = [...document.querySelectorAll(":popover-open, .sidebar__body--over")];
  if (menus.some((menu) => overlaps(menu.getBoundingClientRect(), rect))) return null;
  const messages = [...document.querySelectorAll(MESSAGES)].map((message) => message.getBoundingClientRect());
  const { left, top, right, bottom } = freeOf(rect, messages);
  const [x, y] = [Math.max(0, Math.round(left)), Math.max(0, Math.round(top))];
  return { x, y, width: Math.max(0, Math.round(right) - x), height: Math.max(0, Math.round(bottom) - y) };
}

/** Keeps the page of the tab over its place in the interface. */
export function usePlace(tabId: string, place: RefObject<HTMLElement | null>, shown: boolean): void {
  useEffect(() => {
    const element = place.current;
    if (!element || !shown) return;
    let last = "";
    let frame = 0;
    const update = () => {
      frame = 0;
      const rect = measure(element);
      const text = JSON.stringify(rect);
      if (text === last) return;
      last = text;
      send("browserLayout", tabId, rect);
    };
    const plan = () => {
      frame ||= requestAnimationFrame(update);
    };
    const sizes = new ResizeObserver(plan);
    sizes.observe(element);
    sizes.observe(document.body);
    // Swapped sides and closed dialogs change the place without changing its size.
    const changes = new MutationObserver(plan);
    const attributeFilter = ["open", "class", "style", "data-sorting"];
    changes.observe(document.body, { subtree: true, childList: true, attributeFilter });
    document.addEventListener("toggle", plan, { capture: true });
    update();
    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      changes.disconnect();
      document.removeEventListener("toggle", plan, { capture: true });
      send("browserLayout", tabId, null);
    };
  }, [tabId, place, shown]);
}
