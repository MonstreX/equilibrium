import { barTabId, layoutOf, type PanePath, type Place, panePlaces, panesOf, withShare } from "@shared/panes";
import { t } from "@shared/texts";
import type { AppState, Tab, TabState, TerminalTab } from "@shared/types";
import type { PaneAction } from "../keys";
import { ask, bridge, send, sendShown, settingsNow, showAtOnce, showError, useView } from "../state";
import { focusTerminal } from "./focus";

const BUSY: (TabState | undefined)[] = ["working", "attention", "background"];

/** Whether something works in one of the terminals or chats. */
export const isBusy = (tabs: Tab[]) => tabs.some(({ id }) => BUSY.includes(useView.getState().tabStates[id]));

/** Whether the user wants a question before these terminals or chats are closed. */
export function asksToClose(tabs: Tab[]): boolean {
  const { confirmClose } = settingsNow();
  return confirmClose === "always" || (confirmClose === "busy" && isBusy(tabs));
}

export async function closePane(tab: TerminalTab): Promise<void> {
  const { closePaneTitle: title, closePaneText, closeIdlePane } = t().terminal;
  const text = isBusy([tab]) ? closePaneText : closeIdlePane;
  const agreed = !asksToClose([tab]) || (await ask({ title: title(tab.title), text, action: t().words.close }));
  if (!agreed) return;
  await bridge.invoke("closePane", tab.id);
  focusTerminal();
}

/** The nearest pane on one side of another one. */
export function paneAt(places: Record<string, Place>, id: string, action: PaneAction): string | undefined {
  const from = places[id];
  const middle = ({ left, top, width, height }: Place) => ({ x: left + width / 2, y: top + height / 2 });
  const here = middle(from);
  const isThere: Partial<Record<PaneAction, (place: Place) => boolean>> = {
    toLeft: (place) => place.left + place.width <= from.left + 0.01,
    toRight: (place) => place.left >= from.left + from.width - 0.01,
    toUp: (place) => place.top + place.height <= from.top + 0.01,
    toDown: (place) => place.top >= from.top + from.height - 0.01,
  };
  const distance = (place: Place) => Math.hypot(middle(place).x - here.x, middle(place).y - here.y);
  return Object.entries(places)
    .filter(([, place]) => isThere[action]?.(place))
    .toSorted(([, a], [, b]) => distance(a) - distance(b))[0]?.[0];
}

/** Does what a key asks for in the pane the user works in. */
export function actInPane(root: TerminalTab, pane: TerminalTab, action: PaneAction): void {
  if (action === "right" || action === "down") send("splitPane", pane.id, action);
  else if (action === "close") closePane(pane).catch(showError);
  else {
    const next = paneAt(panePlaces(layoutOf(root)), pane.id, action);
    if (next) send("setActivePane", next);
  }
}

const resized =
  (rootId: string, path: PanePath, share: number) =>
  ({ tabs }: Pick<AppState, "tabs">) => ({
    tabs: tabs.map((tab) =>
      tab.id === rootId && tab.kind === "terminal" ? { ...tab, panes: withShare(layoutOf(tab), path, share) } : tab,
    ),
  });

/** Shows new sizes while the user drags the line. */
export function showSizes(rootId: string, path: PanePath, share: number): void {
  showAtOnce(resized(rootId, path, share));
}

/** The user has let the line go. */
export function keepSizes(rootId: string, path: PanePath, share: number): void {
  sendShown(resized(rootId, path, share), "resizePanes", rootId, path, share);
}

/** The state of a tab in the bar: that of the pane which needs the user most. */
export function stateOfTab(tabs: Tab[], states: Record<string, TabState>, tab: Tab, shown: Tab): TabState {
  const own = panesOf(tabs, tab).map(({ id }) => states[id]);
  const urgent = (["attention", "error", "working"] as const).find((state) => own.includes(state));
  return urgent ?? states[shown.id] ?? "idle";
}

/** The tab in the bar the terminal belongs to. */
export function rootOf(tabs: Tab[], tab: TerminalTab): TerminalTab {
  const root = tabs.find(({ id }) => id === barTabId(tab));
  return root?.kind === "terminal" ? root : tab;
}
