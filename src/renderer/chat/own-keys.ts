import { bridge } from "../state";

/** A click in a page and the change of the focus come here one after another, in either order, within this time. */
const TOGETHER_MS = 1000;
/** `Tab` changes the focus at once. */
const TAB_MS = 200;
const NEVER = Number.NEGATIVE_INFINITY;
/** So often a page may be refused the keys; one that goes on would catch some of them in between. */
const PATIENCE = 2;

/** What had the focus last in the window itself. */
let last: HTMLElement | undefined;
/** The page that has just been refused the keys. */
let refused: { frame: HTMLIFrameElement; at: number } | undefined;
const refusals = new WeakMap<HTMLIFrameElement, number>();
/** What stops each page. */
const stops = new Map<HTMLIFrameElement, () => void>();
let clickedAt = NEVER;
let tabAt = NEVER;
/** The page the user has gone into and has not come back from yet. */
let inside: HTMLIFrameElement | undefined;

const isFrame = (element: Element | null): element is HTMLIFrameElement => element instanceof HTMLIFrameElement;
const isWithin = (at: number, time: number) => performance.now() - at < time;

/**
 * A page of an agent must not take the keys from somebody who is writing. It gets them by a click into it, of which the
 * preload script tells, or by the Tab key. Otherwise they go back to where they were.
 */
function giveBack(): void {
  const { activeElement } = document;
  if (!isFrame(activeElement) || inside === activeElement) return;
  inside = isWithin(clickedAt, TOGETHER_MS) || isWithin(tabAt, TAB_MS) ? activeElement : undefined;
  if (inside) return;
  refused = { frame: activeElement, at: performance.now() };
  const times = (refusals.get(activeElement) ?? 0) + 1;
  refusals.set(activeElement, times);
  if (last?.isConnected) last.focus({ preventScroll: true });
  else activeElement.blur();
  if (times > PATIENCE) stops.get(refused.frame)?.();
}

function clicked(): void {
  clickedAt = performance.now();
  if (!refused || !isWithin(refused.at, TOGETHER_MS) || isFrame(document.activeElement)) return;
  const { frame } = refused;
  refused = undefined;
  refusals.delete(frame);
  if (frame.isConnected) frame.focus({ preventScroll: true });
}

/** The user is back from a page. The click was for that time there, and lets no page in once more. */
function comeBack(): void {
  if (!inside) return;
  inside = undefined;
  clickedAt = NEVER;
}

/** When a page with the keys goes away, the window hears nothing of it: no event tells that the user is back. */
function forgetInside(): void {
  if (!isFrame(document.activeElement)) comeBack();
}

/** Has to be in force as long as there is this page. `stop` ends a page that does not leave the keys alone. */
export function keepKeys(frame: HTMLIFrameElement, stop: () => void): () => void {
  forgetInside();
  stops.set(frame, stop);
  const note = ({ target }: FocusEvent) => {
    if (target instanceof HTMLElement && !isFrame(target)) last = target;
  };
  const press = ({ key }: KeyboardEvent) => {
    tabAt = key === "Tab" ? performance.now() : NEVER;
  };
  // Not inside of the event: the window has not finished moving the focus yet.
  const leave = () => void setTimeout(giveBack);
  if (document.activeElement instanceof HTMLElement && !isFrame(document.activeElement)) last = document.activeElement;
  document.addEventListener("focusin", note);
  document.addEventListener("keydown", press, true);
  window.addEventListener("blur", leave);
  window.addEventListener("focus", comeBack);
  const unhear = bridge.on("pageClicked", clicked);
  return () => {
    document.removeEventListener("focusin", note);
    document.removeEventListener("keydown", press, true);
    window.removeEventListener("blur", leave);
    window.removeEventListener("focus", comeBack);
    unhear();
    stops.delete(frame);
    forgetInside();
  };
}
