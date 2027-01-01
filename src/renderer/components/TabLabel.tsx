import { pathsOf } from "@shared/env";
import { activePane, panesOf } from "@shared/panes";
import { t } from "@shared/texts";
import type { Project, Tab } from "@shared/types";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { showTab } from "../active";
import { isUnused } from "../chat/store";
import { signedAccount } from "../choices";
import { isUnsaved, useEdits } from "../files/edits";
import { StatusText } from "../files/FileTree";
import { statusClass, statusOf, withStatus } from "../files/status";
import { loadStatus, useFiles } from "../files/store";
import { ask, send, showError, useView } from "../state";
import { focusTerminal } from "../terminal/focus";
import { asksToClose, isBusy, stateOfTab } from "../terminal/pane-actions";
import { AccountSign } from "./AccountSign";
import { MenuGroup, MenuItem, MenuList } from "./Menu";
import { TabIcon, tabText } from "./TabIcon";
import { TabUsage } from "./UsageView";

/** The user has just asked to rename the tab, so the field takes the focus. */
function selectAll(field: HTMLInputElement | null): void {
  field?.focus();
  field?.select();
}

/** What git says of the file in the tab. Whether git ignores it, is asked only for files in tabs. */
function useTabStatus({ id, env }: Project, tab: Tab): string | undefined {
  const path = tab.kind === "file" ? tab.path : undefined;
  useEffect(() => {
    if (path) void loadStatus(id);
  }, [id, path]);
  return useFiles((view) => (path ? statusOf(view.status[id], path, { anyCase: pathsOf(env).anyCase }) : undefined));
}

interface Props {
  project: Project;
  tab: Tab;
  active: boolean;
}

/** A tab in the bar, with what it has used under the title: a click opens it; a double click or the menu renames it, or F2 with the focus on it. */
export function TabLabel({ project, tab, active }: Props) {
  const shown = useView(({ app }) => activePane(app?.tabs ?? [], tab));
  const state = useView(({ app, tabStates }) => stateOfTab(app?.tabs ?? [], tabStates, tab, shown));
  const unsaved = useEdits((view) => isUnsaved(view, tab));
  const status = useTabStatus(project, tab);
  const account = useView(({ app }) => (app ? signedAccount(app, shown) : undefined));
  const [renaming, setRenaming] = useState(false);
  const menu = useRef<HTMLDivElement>(null);

  if (renaming) {
    const finish = (title: string) => {
      setRenaming(false);
      if (title.trim() && title !== tab.title) send("renameTab", tab.id, title.trim());
    };
    return (
      <input
        className="field tab-label__field"
        aria-label={t().tabs.name}
        defaultValue={tab.title}
        ref={selectAll}
        onBlur={(event) => finish(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== "Escape") return;
          if (event.key === "Escape") event.currentTarget.value = tab.title;
          event.currentTarget.blur();
          // The keyboard has finished with the name.
          focusTerminal();
        }}
      />
    );
  }
  const rename = () => setRenaming(true);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "F2") rename();
  };
  return (
    <>
      <button
        type="button"
        className="tab-label"
        aria-current={active}
        title={`${[tab.title, account?.name].filter(Boolean).join(" · ")}: ${withStatus(tabText(shown, state), status)}`}
        onClick={() => showTab(tab)}
        onDoubleClick={rename}
        onKeyDown={onKeyDown}
        onContextMenu={(event) => {
          event.preventDefault();
          menu.current?.showPopover({ source: event.currentTarget });
        }}
      >
        <span className="tab-label__name">
          <TabIcon tab={shown} state={state} />
          {account && <AccountSign account={account} />}
          <span className={`tab-label__title${statusClass(status)}`}>{tab.title}</span>
          <StatusText status={status} />
          {unsaved && (
            <span className="tab-label__unsaved" role="img" aria-label={t().tabs.unsaved}>
              ●
            </span>
          )}
        </span>
        <TabUsage tab={shown} look="mini" />
      </button>
      <MenuList ref={menu}>
        <MenuGroup>
          <MenuItem icon="edit" onSelect={rename}>
            {t().tabs.rename}
          </MenuItem>
        </MenuGroup>
        <MenuGroup>
          <MenuItem icon="close" onSelect={() => closeTab(tab).catch(showError)}>
            {t().words.close}
          </MenuItem>
        </MenuGroup>
      </MenuList>
    </>
  );
}

/** What would be lost with the tab, if anything. */
function lossOf(tab: Tab): string | null {
  if (isUnsaved(useEdits.getState(), tab)) return t().tabs.loseEdits;
  // Nothing works in a file or a page, and nothing is lost with a chat that has not begun.
  if (tab.kind !== "terminal" && (tab.kind !== "chat" || isUnused(tab.id))) return null;
  const panes = panesOf(useView.getState().app?.tabs ?? [], tab);
  if (!asksToClose(panes)) return null;
  if (!isBusy(panes)) return tab.kind === "chat" ? t().tabs.keepsChat : t().tabs.loseTerminal;
  if (tab.kind !== "chat") return t().tabs.loseCommand;
  return useView.getState().tabStates[tab.id] === "background" ? t().tabs.loseWork : t().tabs.loseAnswer;
}

export async function closeTab(tab: Tab): Promise<void> {
  const text = lossOf(tab);
  const agreed = !text || (await ask({ title: t().tabs.closeTitle(tab.title), text, action: t().words.close }));
  if (agreed) send("closeTab", tab.id);
}
