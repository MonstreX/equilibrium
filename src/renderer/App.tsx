import { partsOf, rearranged } from "@shared/arrangement";
import { t } from "@shared/texts";
import { type PointerEvent, useEffect } from "react";
import { AboutDialog } from "./about/AboutDialog";
import { BrowserView } from "./browser/BrowserView";
import { SiteRequests } from "./browser/SiteRequests";
import { ChatView } from "./chat/ChatView";
import { PageView } from "./chat/PageView";
import { Dialogs } from "./components/Dialogs";
import { EmptyProject } from "./components/EmptyProject";
import { FindFile } from "./components/FindFile";
import { LimitKeeper } from "./components/LimitSign";
import { LoginNext } from "./components/LoginNext";
import { LoginWindow } from "./components/LoginWindow";
import { MachineGone, MachineParted } from "./components/MachineGone";
import { MachineQuestions } from "./components/MachineQuestions";
import { SessionDialog } from "./components/SessionDialog";
import { Sidebar } from "./components/Sidebar";
import { TabBar } from "./components/TabBar";
import { FileView } from "./files/FileView";
import { PatchView } from "./files/PatchView";
import { SidePanel } from "./files/SidePanel";
import { useFreshStatus } from "./files/store";
import { useGoneServer, usePartedServer } from "./machines";
import { SettingsDialog } from "./settings/SettingsDialog";
import { startSorting } from "./sorting";
import { changeSettings, settingsNow, useLanguage, useSettings, useView } from "./state";
import { StatusBar } from "./status/StatusBar";
import { TitleBar } from "./status/TitleBar";
import { Toolbar } from "./status/Toolbar";
import { Terminals } from "./terminal/Terminals";
import { useDocumentStyle, useTheme } from "./theme";
import { connectZoom } from "./zoom";

export function App() {
  useLanguage();
  const loaded = useView((view) => view.app !== null);
  return (
    <>
      {loaded && <TitleBar />}
      {loaded && <Workspace />}
      <SettingsDialog />
      <LoginWindow />
      <AboutDialog />
      <SessionDialog />
      <FindFile />
      {loaded && <MachineQuestions />}
      <Dialogs />
    </>
  );
}

/** A panel is moved by its header. */
function movePanel(event: PointerEvent<HTMLElement>): void {
  if (!(event.target as Element).closest("[data-panel-header]")) return;
  const onSort = (seen: string[]) => changeSettings({ arrangement: rearranged(settingsNow().arrangement, seen) });
  startSorting(event, { axis: "x", onSort });
}

function Workspace() {
  const settings = useSettings();
  const theme = useTheme();
  const activeProjectId = useView((view) => view.app?.activeProjectId ?? null);
  const hasTabs = useView((view) => view.app?.tabs.some((tab) => tab.projectId === activeProjectId));
  useDocumentStyle(theme, settings);
  const project = useActiveProject();
  const goneServer = useGoneServer(project);
  const partedServer = usePartedServer(project);
  useFreshStatus(goneServer ? null : activeProjectId);
  useEffect(connectZoom, []);
  useEffect(() => {
    // A file dropped past the terminal must not replace the interface.
    const ignore = (event: DragEvent) => event.preventDefault();
    window.addEventListener("dragover", ignore);
    window.addEventListener("drop", ignore);
    return () => {
      window.removeEventListener("dragover", ignore);
      window.removeEventListener("drop", ignore);
    };
  }, []);

  return (
    <div className="workspace" onPointerDown={movePanel}>
      <Toolbar />
      {!settings.leftHidden && <Sidebar />}
      {/* The places are given by `order`: an element that is moved in the document loses its scrolling. */}
      <main
        className="workspace__main"
        data-sort-id="main"
        style={{ order: partsOf(settings.arrangement).indexOf("main") }}
      >
        <TabBar projectId={activeProjectId} />
        <LimitKeeper />
        <SiteRequests />
        <LoginNext />
        {partedServer && <MachineParted machineId={partedServer} />}
        <div className="workspace__content">
          <div className="section" data-section="terminal">
            <Terminals />
          </div>
          <ActivePage />
          {!activeProjectId && <p className="hint">{t().project.noneYet}</p>}
          {goneServer && !partedServer && <MachineGone machineId={goneServer} />}
          {activeProjectId && !hasTabs && !goneServer && <WithoutTabs />}
        </div>
        <BottomLine />
      </main>
      {!settings.rightHidden && <ActiveFiles />}
    </div>
  );
}

function useActiveProject() {
  return useView(({ app }) => app?.projects.find(({ id }) => id === app.activeProjectId));
}

function WithoutTabs() {
  const app = useView((view) => view.app);
  const project = useActiveProject();
  return app && project ? <EmptyProject key={project.id} app={app} project={project} /> : null;
}

function ActiveFiles() {
  const project = useActiveProject();
  return project ? <SidePanel project={project} /> : null;
}

function BottomLine() {
  const project = useActiveProject();
  const { statusBar } = useSettings();
  return project && statusBar ? <StatusBar project={project} /> : null;
}

/** Only the page that is looked at is there; a chat goes on in the main process. */
function ActivePage() {
  const project = useActiveProject();
  const tab = useView(({ app }) => app?.tabs.find(({ id }) => project && id === app.activeTabs[project.id]));
  if (!project || !tab) return null;
  if (tab.kind === "chat")
    return (
      <div className="section" data-section="chat">
        <ChatView key={tab.id} tab={tab} project={project} />
      </div>
    );
  if (tab.kind === "browser") return <BrowserView key={tab.id} tab={tab} env={project.env} />;
  if (tab.kind === "page")
    return (
      <div className="section" data-section="chat">
        <PageView key={tab.id} tab={tab} />
      </div>
    );
  if (tab.kind !== "file" && tab.kind !== "diff") return null;
  return (
    <div className="section" data-section="editor">
      {tab.kind === "file" ? <FileView key={tab.id} tab={tab} /> : <PatchView key={tab.id} tab={tab} />}
    </div>
  );
}
