import { NO_PROJECT } from "@shared/accounts";
import { activePane, barTabId, type Divider, dividers, layoutOf, panePlaces } from "@shared/panes";
import type { TerminalTab } from "@shared/types";
import { type CSSProperties, type PointerEvent, useEffect, useRef } from "react";
import { paneAction } from "../keys";
import { useSettings, useView } from "../state";
import { useTheme } from "../theme";
import { actInPane, keepSizes, rootOf, showSizes } from "./pane-actions";
import { TerminalView } from "./TerminalView";

/** Terminals stay on the page once started: hiding one must not lose its screen. */
export function Terminals() {
  const settings = useSettings();
  const theme = useTheme();
  const app = useView((view) => view.app);
  const tabStates = useView((view) => view.tabStates);
  const tabs = app?.tabs ?? [];
  const activeId = app?.activeProjectId ? app.activeTabs[app.activeProjectId] : undefined;
  const shown = tabs.filter(
    (tab): tab is TerminalTab =>
      tab.kind === "terminal" &&
      // That of a login has a window of its own.
      tab.projectId !== NO_PROJECT &&
      (barTabId(tab) === activeId || tab.id in tabStates),
  );
  const root = shown.find(({ id }) => id === activeId);
  usePaneKeys(activeId);
  return (
    <>
      {shown.map((tab) => {
        const bar = rootOf(tabs, tab);
        return (
          <TerminalView
            key={tab.id}
            tab={tab}
            visible={bar.id === activeId}
            current={activePane(tabs, bar).id === tab.id}
            place={bar.panes ? panePlaces(bar.panes)[tab.id] : undefined}
            settings={settings}
            theme={theme}
          />
        );
      })}
      {root && dividers(layoutOf(root)).map((one) => <PaneDivider key={one.path.join()} root={root} divider={one} />)}
    </>
  );
}

/** Before the terminal and the input field get these keys. */
function usePaneKeys(activeId: string | undefined): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const action = paneAction(event);
      const tabs = useView.getState().app?.tabs ?? [];
      const root = tabs.find(({ id }) => id === activeId);
      const inTerminal = event.target instanceof Element && event.target.closest(".workspace .terminal-view");
      if (!action || !inTerminal || root?.kind !== "terminal") return;
      event.preventDefault();
      event.stopPropagation();
      // A key that is held down would close or split one pane after another.
      if (event.repeat && !action.startsWith("to")) return;
      actInPane(root, activePane(tabs, root) as TerminalTab, action);
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [activeId]);
}

function dividerPlace({ side, share, place }: Divider): CSSProperties {
  const { left, top, width, height } = place;
  if (side === "right") {
    return { insetInlineStart: `${left + width * share}%`, insetBlockStart: `${top}%`, blockSize: `${height}%` };
  }
  return { insetInlineStart: `${left}%`, insetBlockStart: `${top + height * share}%`, inlineSize: `${width}%` };
}

/** The line between two panes: dragging it changes their sizes. */
function PaneDivider({ root, divider }: { root: TerminalTab; divider: Divider }) {
  const { side, place, path } = divider;
  /** Kept here: any news of the core brings the old sizes back until the new ones are saved. */
  const chosen = useRef<number | null>(null);
  const move = (event: PointerEvent<HTMLElement>) => {
    const { currentTarget: line, pointerId, clientX, clientY } = event;
    const area = line.offsetParent?.getBoundingClientRect();
    if (!area || !line.hasPointerCapture(pointerId)) return;
    const share =
      side === "right"
        ? (((clientX - area.left) / area.width) * 100 - place.left) / place.width
        : (((clientY - area.top) / area.height) * 100 - place.top) / place.height;
    chosen.current = Math.min(1, Math.max(0, share));
    showSizes(root.id, path, chosen.current);
  };
  const release = () => {
    if (chosen.current === null) return;
    keepSizes(root.id, path, chosen.current);
    chosen.current = null;
  };
  return (
    <div
      className={`pane-divider pane-divider--${side}`}
      style={dividerPlace(divider)}
      onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
      onPointerMove={move}
      onPointerUp={release}
    />
  );
}
