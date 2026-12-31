import { accountFor, agentOf } from "@shared/accounts";
import { aboutAgent } from "@shared/agents";
import { activePane, isInBar } from "@shared/panes";
import { t } from "@shared/texts";
import type { Tab } from "@shared/types";
import { useState } from "react";
import { Icon } from "../icons/Icon";
import { useGoneServer } from "../machines";
import { startSorting } from "../sorting";
import { ask, bridge, send, showError, sortTabs, useView } from "../state";
import { AccountSign } from "./AccountSign";
import { IconButton } from "./IconButton";
import { NewTabMenu } from "./NewTabMenu";
import { ProviderIcon } from "./ProviderIcon";
import { closeTab, TabLabel } from "./TabLabel";
import { isAgentTab } from "./TabSession";

export function TabBar({ projectId }: { projectId: string | null }) {
  const app = useView((view) => view.app);
  const project = app?.projects.find(({ id }) => id === projectId);
  const tabs = project ? (app?.tabs.filter((tab) => tab.projectId === projectId && isInBar(tab)) ?? []) : [];
  const activeId = projectId ? app?.activeTabs[projectId] : undefined;
  const active = tabs.find(({ id }) => id === activeId);
  const isGone = useGoneServer(project) !== undefined;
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
      {project && !isGone && <NewTabMenu project={project} />}
      <span className="tab-bar__space" />
      {active?.kind === "terminal" && <SplitButtons pane={activePane(app?.tabs ?? [], active)} />}
      {active && <SessionControl tab={activePane(app?.tabs ?? [], active)} />}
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

/** Who works in a terminal. A chat has this below its input field, and an ordinary terminal has no agent. */
function SessionControl({ tab }: { tab: Tab }) {
  // The user may have started another one there by hand, or ended the agent: then only a shell is left.
  const provider = isAgentTab(tab) ? agentOf(tab) : undefined;
  const account = useView(({ app }) =>
    app && provider && isAgentTab(tab) ? accountFor(app, tab, provider) : undefined,
  );
  if (!provider || !isAgentTab(tab)) return null;
  const words = [aboutAgent(provider).name, account?.name].filter(Boolean).join(", ");
  const label = `${t().session.worker}: ${words}`;
  return (
    <button
      type="button"
      className="tab-bar__button"
      aria-label={label}
      title={tab.running ? t().session.byHand : label}
      disabled={tab.running !== undefined}
      onClick={() => useView.setState({ session: { page: "new", tabId: tab.id } })}
    >
      {account ? <AccountSign account={account} /> : <ProviderIcon provider={provider} />}
      <span className="tab-bar__words">{words}</span>
    </button>
  );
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
  const label = chat ? t().tabs.toTerminal : t().tabs.toChat;
  const agent = chat ? aboutAgent(tab.provider).name : "";
  const isDue = chat && tab.due !== undefined;
  // A terminal knows only the conversation of the last agent.
  const partly = chat && tab.before ? t().tabs.onlyLast(agent) : label;
  return (
    <button
      type="button"
      className="tab-bar__button"
      aria-label={label}
      title={isDue ? t().agents.historyDue(agent) : partly}
      disabled={moving === tab.id || isDue}
      onClick={move}
    >
      <Icon name={chat ? "terminal" : "chat"} />
      <span className="tab-bar__words">{label}</span>
    </button>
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
