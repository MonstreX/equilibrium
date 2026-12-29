import { accountOfTab, agentOf, shellEnv } from "@shared/accounts";
import { activePane } from "@shared/panes";
import { t } from "@shared/texts";
import type { FileTab, Project, Tab } from "@shared/types";
import { envName } from "../accounts";
import { useSeconds } from "../components/seconds";
import { openGit, useFiles } from "../files/store";
import { onLinux } from "../host";
import { Icon } from "../icons/Icon";
import { splitPath } from "../paths";
import { SettingsSign } from "../settings/SettingsButton";
import { copyText, send, useView } from "../state";
import { useFacts, useLanguageName } from "./facts";
import { Part } from "./Part";
import { clock, isBusy, useTurns } from "./turns";

function GitParts({ projectId }: { projectId: string }) {
  const status = useFiles((view) => view.status[projectId]);
  if (!status?.isRepo) return null;
  const { branch, changes, ahead, behind } = status;
  const words = t().status;
  const apart = [ahead ? words.ahead(ahead) : "", behind ? words.behind(behind) : ""].filter(Boolean);
  return (
    <>
      <Part hint={[t().files.branchIs(branch ?? t().changes.noBranch), ...apart].join("\n")} onClick={openGit}>
        <Icon name="branch" />
        <span className="status-bar__name">{branch ?? t().changes.noBranch}</span>
        {ahead ? <span>↑{ahead}</span> : null}
        {behind ? <span>↓{behind}</span> : null}
      </Part>
      {changes.length > 0 && (
        <Part hint={t().changes.count(changes.length)} onClick={() => send("openDiff", projectId, null)}>
          <Icon name="edit" />
          {changes.length}
        </Part>
      )}
    </>
  );
}

/** How long the agent or the command has been working, or how long the last work took. */
function TimePart({ tabId }: { tabId: string }) {
  const turn = useTurns((turns) => turns[tabId]);
  const busy = useView(({ tabStates }) => isBusy(tabStates[tabId]));
  const now = useSeconds(busy);
  if (!turn) return null;
  return (
    <Part hint={busy ? t().status.lasts : t().status.took}>
      <Icon name="clock" />
      {clock(turn.tookMs ?? now - turn.began)}
    </Part>
  );
}

function WorkParts({ tab }: { tab: Extract<Tab, { kind: "chat" | "terminal" }> }) {
  const account = useView(({ app }) => (app && agentOf(tab) ? accountOfTab(app, tab)?.name : undefined));
  const folder = tab.kind === "terminal" ? tab.cwd : undefined;
  const [start, end] = splitPath(folder ?? "");
  return (
    <>
      <TimePart key={tab.id} tabId={tab.id} />
      {folder && (
        <Part hint={`${folder}\n${t().status.copyFolder}`} onClick={() => copyText(folder)}>
          <Icon name="folder" />
          <span className="status-bar__path">
            <span className="status-bar__name">{start}</span>
            <span>{end}</span>
          </span>
        </Part>
      )}
      {account && (
        <Part hint={t().usage.account(account)}>
          <span className="status-bar__name">{account}</span>
        </Part>
      )}
    </>
  );
}

function FileParts({ tab }: { tab: FileTab }) {
  const { caret, isUtf8, lineEnds } = useFacts();
  const language = useLanguageName(tab.path);
  const words = t().status;
  return (
    <>
      {caret && (
        <Part hint={words.caret}>
          {words.place(caret.row, caret.column)}
          {caret.selected > 0 && ` (${words.selected(caret.selected)})`}
        </Part>
      )}
      {isUtf8 && <Part hint={words.encoding}>UTF-8</Part>}
      {lineEnds && <Part hint={words.lineEnds}>{lineEnds}</Part>}
      {language && <Part hint={words.language}>{language}</Part>}
    </>
  );
}

/** At the left what is true for the whole project, at the right what belongs to the open tab, as in VS Code. */
export function StatusBar({ project }: { project: Project }) {
  const tab = useView(({ app }) => {
    const open = app?.tabs.find(({ id }) => id === app.activeTabs[project.id]);
    return app && open && activePane(app.tabs, open);
  });
  return (
    <section className="status-bar" aria-label={t().status.bar}>
      <SettingsSign />
      <GitParts projectId={project.id} />
      <span className="status-bar__space" />
      {(tab?.kind === "chat" || tab?.kind === "terminal") && <WorkParts tab={tab} />}
      {tab?.kind === "file" && <FileParts tab={tab} />}
      {/* Linux has only itself. */}
      {!onLinux() && (
        <Part hint={t().status.environment}>
          {envName(tab?.kind === "terminal" ? shellEnv(tab.shell) : project.env)}
        </Part>
      )}
    </section>
  );
}
