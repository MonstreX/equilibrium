import type { PaneLayout, PaneSplit, Tab, TerminalTab } from "./types";

/** Which of the two parts of every split leads to a place in the layout. */
export type PanePath = ("first" | "second")[];

/** A part of the area of a tab, in percent of it. */
export interface Place {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** No part of a split gets smaller than this. */
const SMALLEST = 0.1;

export function paneIds(layout: PaneLayout): string[] {
  return typeof layout === "string" ? [layout] : [...paneIds(layout.first), ...paneIds(layout.second)];
}

/** The new pane takes a half of the place of the old one. */
export function withPane(layout: PaneLayout, id: string, side: PaneSplit["side"], added: string): PaneLayout {
  if (layout === id) return { side, share: 0.5, first: id, second: added };
  if (typeof layout === "string") return layout;
  return {
    ...layout,
    first: withPane(layout.first, id, side, added),
    second: withPane(layout.second, id, side, added),
  };
}

/** The neighbour takes the place of the pane that goes; `null` if it was the only one. */
export function withoutPane(layout: PaneLayout, id: string): PaneLayout | null {
  if (typeof layout === "string") return layout === id ? null : layout;
  const first = withoutPane(layout.first, id);
  const second = withoutPane(layout.second, id);
  return first && second ? { ...layout, first, second } : (first ?? second);
}

export function withShare(layout: PaneLayout, [step, ...rest]: PanePath, share: number): PaneLayout {
  if (typeof layout === "string") return layout;
  if (!step) return { ...layout, share: Math.min(1 - SMALLEST, Math.max(SMALLEST, share)) };
  return { ...layout, [step]: withShare(layout[step], rest, share) };
}

function parts({ side, share }: PaneSplit, { left, top, width, height }: Place): [Place, Place] {
  if (side === "right") {
    const first = width * share;
    return [
      { left, top, width: first, height },
      { left: left + first, top, width: width - first, height },
    ];
  }
  const first = height * share;
  return [
    { left, top, width, height: first },
    { left, top: top + first, width, height: height - first },
  ];
}

const WHOLE: Place = { left: 0, top: 0, width: 100, height: 100 };

export function panePlaces(layout: PaneLayout, place = WHOLE): Record<string, Place> {
  if (typeof layout === "string") return { [layout]: place };
  const [first, second] = parts(layout, place);
  return { ...panePlaces(layout.first, first), ...panePlaces(layout.second, second) };
}

export interface Divider {
  path: PanePath;
  side: PaneSplit["side"];
  share: number;
  /** The place of both parts together. */
  place: Place;
}

export function dividers(layout: PaneLayout, place = WHOLE, path: PanePath = []): Divider[] {
  if (typeof layout === "string") return [];
  const [first, second] = parts(layout, place);
  return [
    { path, side: layout.side, share: layout.share, place },
    ...dividers(layout.first, first, [...path, "first"]),
    ...dividers(layout.second, second, [...path, "second"]),
  ];
}

/** The tab in the bar a pane belongs to; any other tab is its own one. */
export function barTabId(tab: Tab): string {
  return (tab.kind === "terminal" && tab.paneOf) || tab.id;
}

/** The tabs of the bar: the panes are inside of theirs. */
export const isInBar = (tab: Tab): boolean => barTabId(tab) === tab.id;

/** A tab of the bar with all its panes. */
export function panesOf(tabs: Tab[], tab: Tab): Tab[] {
  return tabs.filter((other) => barTabId(other) === tab.id);
}

/** The pane the user works in; a tab that is not split is its own one. */
export function activePane(tabs: Tab[], tab: Tab): Tab {
  const id = tab.kind === "terminal" ? tab.activePane : undefined;
  return (id && panesOf(tabs, tab).find((pane) => pane.id === id)) || tab;
}

/** The layout of a tab in the bar. */
export const layoutOf = (tab: TerminalTab): PaneLayout => tab.panes ?? tab.id;
