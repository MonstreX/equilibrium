import { t } from "@shared/texts";
import { openGit, useFiles } from "../files/store";
import { Icon } from "../icons/Icon";
import { useView } from "../state";
import { agentsIn, goToNext } from "./agents";
import { Part } from "./Part";

/** In the place of the title bar of Windows: the window is moved by it. Its last three buttons are drawn by Windows. */
export function TitleBar() {
  const projectId = useView(({ app }) => app?.activeProjectId ?? null);
  return (
    <header className="title-bar">
      <span className="title-bar__space" />
      {projectId && <ChangedLines projectId={projectId} />}
      <AgentParts />
    </header>
  );
}

/** What has been changed in the project since the last commit. */
function ChangedLines({ projectId }: { projectId: string }) {
  const status = useFiles((view) => view.status[projectId]);
  if (!status?.changes.length) return null;
  const { changes, lines } = status;
  return (
    <Part hint={`${t().changes.count(changes.length)}\n${t().status.lines}`} onClick={openGit}>
      <span>±</span>
      {lines ? (
        <>
          <span className="title-bar__added">+{lines.added}</span>
          <span className="title-bar__removed">−{lines.removed}</span>
        </>
      ) : (
        changes.length
      )}
    </Part>
  );
}

/** In all projects: a project that is not on the screen shows little of what goes on in it. */
function AgentParts() {
  const working = useView((view) => agentsIn(view, "working").length);
  const waiting = useView((view) => agentsIn(view, "attention").length);
  const background = useView((view) => agentsIn(view, "background").length);
  const words = t().status;
  return (
    <>
      {waiting > 0 && (
        <Part look="waits" hint={words.waiting(waiting)} onClick={() => goToNext("attention")}>
          <Icon name="chat" />
          {waiting}
        </Part>
      )}
      {working > 0 && (
        <Part hint={words.working(working)} onClick={() => goToNext("working")}>
          <span className="status-bar__works" />
          {working}
        </Part>
      )}
      {background > 0 && (
        <Part hint={words.background(background)} onClick={() => goToNext("background")}>
          <span className="status-bar__background" />
          {background}
        </Part>
      )}
    </>
  );
}
