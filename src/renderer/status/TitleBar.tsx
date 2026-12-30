import { partsOf, sideOf } from "@shared/arrangement";
import { t } from "@shared/texts";
import { IconButton } from "../components/IconButton";
import { openGit, useFiles } from "../files/store";
import { Icon } from "../icons/Icon";
import { changeSettings, useSettings, useView } from "../state";
import { agentsIn, goToNext } from "./agents";
import { Part } from "./Part";

/** In the place of the title bar of Windows: the window is moved by it. Its last three buttons are drawn by Windows. */
export function TitleBar() {
  const projectId = useView(({ app }) => app?.activeProjectId ?? null);
  return (
    <header className="title-bar">
      <PanelButtons side="left" />
      <IconButton
        icon="clock"
        label={t().past.all}
        onClick={() => useView.setState({ session: { page: "continue" } })}
      />
      <span className="title-bar__space" />
      {projectId && <ChangedLines projectId={projectId} />}
      <AgentParts />
      <PanelButtons side="right" />
    </header>
  );
}

/** Hide and show the panels of this side of the window, in their order. */
function PanelButtons({ side }: { side: "left" | "right" }) {
  const { leftHidden, rightHidden, arrangement } = useSettings();
  const panels = {
    projects: { hidden: leftHidden, words: t().project, turned: { leftHidden: !leftHidden } },
    files: { hidden: rightHidden, words: t().files, turned: { rightHidden: !rightHidden } },
  };
  return partsOf(arrangement).map((part) => {
    if (part === "main" || sideOf(arrangement, part) !== side) return null;
    const { hidden, words, turned } = panels[part];
    const icon = side === "left" ? "panelLeft" : "panelRight";
    const label = hidden ? words.show : words.hide;
    return <IconButton key={part} icon={icon} label={label} onClick={() => changeSettings(turned)} />;
  });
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
