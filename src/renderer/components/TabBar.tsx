import { aboutAgent } from "@shared/agents";
import { activePane, isInBar } from "@shared/panes";
import { t } from "@shared/texts";
import type { Tab } from "@shared/types";
import { useState } from "react";
import { startSorting } from "../sorting";
import { ask, bridge, send, showError, sortTabs, useView } from "../state";
import { IconButton } from "./IconButton";
import { NewTabMenu } from "./NewTabMenu";
import { closeTab, TabLabel } from "./TabLabel";

export function TabBar({ projectId }: { projectId: string | null }) {
  const app = useView((view) => view.app);
  const project = app?.projects.find(({ id }) => id === projectId);
  const tabs = project ? (app?.tabs.filter((tab) => tab.projectId === projectId && isInBar(tab)) ?? []) : [];
  const activeId = projectId ? app?.activeTabs[projectId] : undefined;
  const active = tabs.find(({ id }) => id === activeId);
  return (
    <nav className="tab-bar" aria-label={t().tabs.list}>
      <ul
        className="tab-bar__list"
        data-sort-scroll
        onPointerDown={(event) =>
          projectId && startSorting(event, { axis: "x", onSort: (ids) => sortTabs(projectId, ids) })
        }
      >
        {project &&
          tabs.map((tab) => (
            <li
              key={tab.id}
              className={`tab-bar__tab${tab.id === activeId ? " tab-bar__tab--active" : ""}`}
              data-sort-id={tab.id}
            >
              <TabLabel project={project} tab={tab} active={tab.id === activeId} />
              <IconButton
                icon="close"
                label={t().tabs.closeOne(tab.title)}
                onClick={() => closeTab(tab).catch(showError)}
              />
            </li>
          ))}
      </ul>
      {project && <NewTabMenu project={project} />}
      <span className="tab-bar__space" />
      {active?.kind === "terminal" && <SplitButtons pane={activePane(app?.tabs ?? [], active)} />}
      {active && <MoveButton tab={activePane(app?.tabs ?? [], active)} />}
    </nav>
  );
}

const SPLITS = [
  { side: "right", label: "splitRight", icon: "twoColumns" },
  { side: "down", label: "splitDown", icon: "splitDown" },
] as const;

function SplitButtons({ pane }: { pane: Tab }) {
  return SPLITS.map(({ side, label, icon }) => (
    <IconButton key={side} icon={icon} label={t().tabs[label]} onClick={() => send("splitPane", pane.id, side)} />
  ));
}

/** Of an agent without records nobody knows which conversation it has begun in a terminal. */
function canMove(tab: Tab): boolean {
  if (tab.kind === "chat") return aboutAgent(tab.provider).resumesInTerminal;
  if (tab.kind !== "terminal" || !tab.agent) return false;
  const { resumesInTerminal, profile } = aboutAgent(tab.agent.provider);
  return resumesInTerminal && (profile !== undefined || tab.agent.sessionId !== undefined);
}

/** Moves the conversation of the tab from the chat to the terminal and back. */
function MoveButton({ tab }: { tab: Tab }) {
  const [moving, setMoving] = useState<string | null>(null);
  const chat = tab.kind === "chat";
  const move = () => {
    setMoving(tab.id);
    moveTab(tab)
      .catch(showError)
      .finally(() => setMoving(null));
  };
  if (!canMove(tab)) return null;
  return (
    <IconButton
      icon={chat ? "terminal" : "chat"}
      label={chat ? t().tabs.toTerminal : t().tabs.toChat}
      disabled={moving === tab.id}
      onClick={move}
    />
  );
}

async function moveTab(tab: Tab): Promise<void> {
  const state = useView.getState().tabStates[tab.id];
  const agreed =
    !["working", "attention", "background"].includes(state) ||
    (await ask({
      title: t().switching.busyTitle,
      text: t().tabs.moveText,
      action: t().tabs.moveAction,
    }));
  if (agreed) await bridge.invoke(tab.kind === "chat" ? "chatToTerminal" : "terminalToChat", tab.id);
}
