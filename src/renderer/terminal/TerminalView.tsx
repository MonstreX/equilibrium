import { shellEnv } from "@shared/accounts";
import { distroOf } from "@shared/env";
import type { Place } from "@shared/panes";
import { t } from "@shared/texts";
import type { Settings, TerminalTab, Theme } from "@shared/types";
import { type CSSProperties, type DragEvent, useEffect, useRef, useState } from "react";
import { IconButton } from "../components/IconButton";
import { Loading } from "../components/Loading";
import { draggedFiles } from "../files/drag";
import { useIsAway } from "../machines";
import { send, showError } from "../state";
import { CommandBar } from "./CommandBar";
import { CommandField, type FieldHandle } from "./CommandField";
import { closePane } from "./pane-actions";
import { CLOSED, type FieldState } from "./prompt";
import { SearchBar } from "./SearchBar";
import { TerminalSession } from "./session";
import "@xterm/xterm/css/xterm.css";

interface Props {
  tab: TerminalTab;
  visible: boolean;
  /** The pane the user works in; a tab that is not split has only this one. */
  current: boolean;
  /** Where the pane is in a tab that is split. */
  place?: Place;
  settings: Settings;
  theme: Theme;
}

const inPlace = ({ left, top, width, height }: Place): CSSProperties => ({
  insetInlineStart: `${left}%`,
  insetBlockStart: `${top}%`,
  inlineSize: `${width}%`,
  blockSize: `${height}%`,
});

export function TerminalView({ tab, visible, current, place, settings, theme }: Props) {
  const { id: tabId, projectId, shell } = tab;
  const host = useRef<HTMLDivElement>(null);
  const look = useRef({ settings, theme });
  const input = useRef<FieldHandle>(null);
  const [session, setSession] = useState<TerminalSession | null>(null);
  const [running, setRunning] = useState(true);
  const [started, setStarted] = useState(false);
  const [searching, setSearching] = useState(false);
  const [field, setField] = useState<FieldState>(CLOSED);

  useEffect(() => {
    if (!host.current) return;
    const created = new TerminalSession(tabId, projectId, shell, host.current, look.current, {
      running: setRunning,
      started: setStarted,
      search: () => setSearching(true),
      field: setField,
      insert: (text) => input.current?.insert(text),
      prepend: (text) => input.current?.prepend(text),
      text: () => input.current?.text() ?? "",
    });
    const observer = new ResizeObserver(() => created.fit());
    observer.observe(host.current);
    setSession(created);
    return () => {
      observer.disconnect();
      created.dispose();
    };
  }, [tabId, projectId, shell]);

  useEffect(() => session?.restyle(settings, theme), [session, settings, theme]);
  useEffect(() => session?.show(visible, current), [session, visible, current]);
  const isAway = useIsAway(projectId);
  useEffect(() => session?.part(isAway), [session, isAway]);

  const drop = (event: DragEvent) => {
    event.preventDefault();
    const inside = draggedFiles(event.dataTransfer);
    const paste =
      inside.length > 0 ? session?.pasteProjectFiles(inside) : session?.pasteFiles([...event.dataTransfer.files]);
    paste?.catch(showError);
  };
  const restart = () => {
    send("termRestart", tabId);
    // The button is about to disappear, and the keys belong to the new shell.
    session?.focus();
  };
  const closeSearch = () => {
    setSearching(false);
    session?.focus();
  };

  return (
    <section
      className={`terminal-view${current ? " terminal-view--current" : ""}${place ? " terminal-view--pane" : ""}`}
      style={place && inPlace(place)}
      hidden={!visible}
      aria-label={t().terminal.title}
      onDrop={drop}
      onFocus={() => {
        if (!current) send("setActivePane", tabId);
      }}
    >
      {tab.commandId && <CommandBar tab={tab} running={running} />}
      {searching && session && <SearchBar search={session.search} onClose={closeSearch} />}
      {place && (
        <IconButton
          icon="close"
          label={t().terminal.closePane(tab.title)}
          title={t().terminal.closePaneKeys}
          className="terminal-view__close"
          onClick={() => closePane(tab).catch(showError)}
        />
      )}
      <div className="terminal-view__screen">
        <div className="terminal-view__host" ref={host} />
        {/* A saved command may have nothing to say, and its bar shows that it runs. */}
        {running && !started && !isAway && !tab.commandId && (
          <Loading
            text={t().terminal.starting}
            more={distroOf(shellEnv(shell)) === null ? undefined : t().terminal.startingLinux}
          />
        )}
        {session && <CommandField ref={input} tabId={tabId} projectId={projectId} session={session} state={field} />}
      </div>
      {!running && !tab.commandId && (
        <div className="terminal-view__ended">
          <span>{t().terminal.ended}</span>
          <button type="button" className="button" onClick={restart}>
            {t().words.startAgain}
          </button>
        </div>
      )}
    </section>
  );
}
