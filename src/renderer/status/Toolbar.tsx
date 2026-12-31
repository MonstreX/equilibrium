import { t } from "@shared/texts";
import { newsFor, openAbout, openUpdates, useAbout } from "../about/updates";
import { togglePanel, useFiles } from "../files/store";
import { Icon, type IconName } from "../icons/Icon";
import { changeSettings, useSettings, useView } from "../state";

interface ToolProps {
  icon: IconName;
  /** Gives the sign its colour. */
  look: "projects" | "sessions" | "files" | "git" | "about" | "updates" | "settings";
  /** What the button does: its name for screen readers, and the hint without another one. */
  label: string;
  title?: string;
  /** What it shows is on the screen. */
  isOpen?: boolean;
  /** There is something to look at. */
  hasNews?: boolean;
  disabled?: boolean;
  onClick(): void;
}

function Tool({ icon, look, label, title = label, isOpen, hasNews, disabled, onClick }: ToolProps) {
  const className = `toolbar__button toolbar__button--${look}${isOpen ? " toolbar__button--open" : ""}`;
  return (
    <button type="button" className={className} aria-label={label} title={title} disabled={disabled} onClick={onClick}>
      <Icon name={icon} />
      {hasNews && <span className="toolbar__news" />}
    </button>
  );
}

function PanelTools() {
  const { leftHidden, rightHidden } = useSettings();
  const panel = useFiles((view) => view.panel);
  // Files and git belong to a project.
  const hasProject = useView(({ app }) => !!app?.activeProjectId);
  const isShown = (one: typeof panel) => hasProject && !rightHidden && panel === one;
  const { files, project, past } = t();
  return (
    <>
      <Tool
        icon="projects"
        look="projects"
        label={leftHidden ? project.show : project.hide}
        isOpen={!leftHidden}
        onClick={() => changeSettings({ leftHidden: !leftHidden })}
      />
      <Tool
        icon="clock"
        look="sessions"
        label={past.all}
        onClick={() => useView.setState({ session: { page: "continue" } })}
      />
      <Tool
        icon="folder"
        look="files"
        label={isShown("files") ? files.hide : files.show}
        isOpen={isShown("files")}
        disabled={!hasProject}
        onClick={() => togglePanel("files")}
      />
      <Tool
        icon="branch"
        look="git"
        label={isShown("git") ? files.hideGit : files.showGit}
        isOpen={isShown("git")}
        disabled={!hasProject}
        onClick={() => togglePanel("git")}
      />
    </>
  );
}

/** A dot tells of a newer version, and the hint says which. */
function UpdatesTool() {
  const news = useAbout(newsFor);
  const version = useAbout(({ update }) => update?.release?.version ?? "");
  const words = {
    offered: () => t().about.available(version),
    ready: () => t().about.ready(version),
    updated: () => t().about.hasUpdated,
  };
  const { updates } = t().about;
  const label = news ? `${updates}. ${words[news]()}` : updates;
  return <Tool icon="download" look="updates" label={label} hasNews={news !== null} onClick={openUpdates} />;
}

/** At the left edge of the window, however the panels stand: what is done most often, and below it the app itself. */
export function Toolbar() {
  return (
    <nav className="toolbar" aria-label={t().status.tools}>
      <PanelTools />
      <span className="toolbar__space" />
      <Tool icon="info" look="about" label={t().about.title} onClick={openAbout} />
      <UpdatesTool />
      <Tool
        icon="settings"
        look="settings"
        label={t().settings.title}
        title={`${t().settings.title} (Ctrl+,)`}
        onClick={() => useView.setState({ settingsPage: "general" })}
      />
    </nav>
  );
}
