import { t } from "@shared/texts";
import type { TerminalTab } from "@shared/types";
import { IconButton } from "../components/IconButton";
import { send, useView } from "../state";

/** The saved command of a tab with what can be done with it. */
export function CommandBar({ tab, running }: { tab: TerminalTab; running: boolean }) {
  const command = useView(({ app }) =>
    app?.projects.find(({ id }) => id === tab.projectId)?.commands.find(({ id }) => id === tab.commandId),
  );
  const state = useView((view) => view.tabStates[tab.id]) ?? "idle";
  const works = running && (state === "working" || state === "attention");
  return (
    <div className="command-bar">
      <code className="command-bar__line" title={command?.command}>
        {command?.command ?? t().terminal.commandGone}
      </code>
      <span className="command-bar__state" role="status">
        {t().terminal.states[state]}
      </span>
      {!works && (
        <IconButton icon="play" label={t().terminal.run} disabled={!command} onClick={() => send("termRun", tab.id)} />
      )}
      {works && (
        <>
          <IconButton icon="stop" label={t().words.stop} onClick={() => send("termStop", tab.id)} />
          <IconButton
            icon="refresh"
            label={t().terminal.restart}
            disabled={!command}
            onClick={() => send("termRun", tab.id)}
          />
        </>
      )}
    </div>
  );
}
