import { dirname, join } from "node:path";
import { alertKind, soundFor } from "@shared/alerts";
import type { BrowserAgentsState, Events } from "@shared/api";
import { findTheme } from "@shared/defaults";
import { isWindows } from "@shared/env";
import { APP_NAME } from "@shared/name";
import { setLanguage, t } from "@shared/texts";
import type { AppState } from "@shared/types";
import { app, type BrowserWindow, dialog, Notification, nativeTheme, powerMonitor, shell } from "electron";
import { type Alert, alertOf, OneSound } from "./alerts";
import { Background, type Place } from "./background";
import type { Order } from "./browser/orders";
import { desktop } from "./desktop";
import { startAfter } from "./env/alone";
import { host } from "./env/host";
import { factsOf } from "./facts";
import { wasShown } from "./first-show";
import { connect, sender, windowHandlers } from "./ipc/connect";
import { speakAsBefore } from "./language";
import { takeLoginVariables } from "./login";
import { type Place as MachinePlace, MachinesDesk } from "./machines/desk";
import { Notices } from "./notices";
import { PagesDesk } from "./pages/desk";
import { SlowLog } from "./slow";
import { Taskbar } from "./taskbar";
import { colourTitleBar } from "./title-bar";
import type { Updater } from "./update/updater";
import { shippedNotes, updateHandlers, updaterOf } from "./updating";
import { Crashes, openWindow } from "./window";

/** Time for the page to close; a page that is being loaded at this moment never answers. */
const PAGE_CLOSES_MS = 1000;
/** Time for the page to hand over what has been typed last. */
const PAGE_ANSWERS_MS = 3000;
/** The refusal of another program may stop the end of Windows. */
const END_REFUSED_MS = 60_000;
/** When the start is over, the disk is free for it. */
const SHORTCUTS_AFTER_MS = 5000;
/** Windows may end this process as soon as it has heard about the end; the last words have to get out before. */
const LAST_WORDS_MS = 300;

function applySettings({ settings }: AppState): void {
  setLanguage(settings.language);
  const source = settings.theme === "system" ? "system" : findTheme(settings, true).dark ? "dark" : "light";
  if (nativeTheme.themeSource !== source) nativeTheme.themeSource = source;
}

/** Only the user can decide about the work in a core that hangs. `server`: its name, if the core is not the own one. */
async function askAboutCore(problem: "silent" | "ending", server?: string): Promise<"wait" | "end"> {
  await app.whenReady();
  const { coreSilent, coreStays } = server === undefined ? t().app : t().machines.core(server);
  const { response } = await dialog.showMessageBox({
    type: "warning",
    title: APP_NAME,
    message: problem === "silent" ? coreSilent : coreStays,
    detail: t().app.coreHangs,
    buttons: [t().app.waitMore, t().app.endByForce],
  });
  return response === 1 ? "end" : "wait";
}

/** The process with the window. Everything that must survive its failure is in the core, see ADR-0003. */
export class App {
  private window: BrowserWindow | undefined;
  private readonly background: Background;
  private readonly send = sender(() => this.window);
  private readonly notices = new Notices((message) => this.send("problem", { message }));
  private readonly crashes = new Crashes();
  private readonly slow: SlowLog;
  private readonly taskbar = new Taskbar(() => this.window);
  private readonly pages = new PagesDesk(() => this.window, {
    state: (state) => this.send("browserState", state),
    at: (...said) => {
      if (!this.machines.tellOwner(said[0], "pageAt", said)) this.background.tell("pageAt", ...said);
    },
    opens: (...said) => {
      if (!this.machines.tellOwner(said[0], "pageOpens", said)) this.background.tell("pageOpens", ...said);
    },
    done: (orderId, outcome) => {
      if (!this.machines.orderDone(orderId, outcome)) this.background.tell("browserDone", orderId, outcome);
    },
    through: (projectId) => this.machines.through(projectId),
    settings: () => {
      this.window?.webContents.focus();
      this.send("settingsKey", null);
    },
  });
  private readonly machines: MachinesDesk;
  /** As the core has told it last, together with the tabs of the servers. */
  private state: AppState | undefined;
  /** The same without the servers. */
  private own: AppState | undefined;
  /** What the agents of this computer do in the browser. */
  private browsing: BrowserAgentsState = { driven: [], requests: [] };
  /** The last notification of every tab: one that is forgotten would not answer a click. */
  private readonly shown = new Map<string, Notification>();
  private readonly oneSound = new OneSound();
  /** The processes are being ended; nothing new may start. */
  private stopping = false;
  /** The page has handed over everything. */
  private pageReady: () => void = () => undefined;
  /** Until this time Windows may be shutting down, and it ends processes in any order. */
  private windowsEnds = 0;

  private readonly dataDir: string;
  private readonly updates: Updater;
  /** The end is only for a new version of the app. */
  private comesBack = false;

  constructor(place: Place, machines: MachinePlace) {
    this.dataDir = place.dataDir;
    speakAsBefore(place.dataDir);
    this.machines = new MachinesDesk(machines, {
      states: (states) => this.send("machines", states),
      questions: (questions) => this.send("machineQuestions", questions),
      receive: (event, payload) => this.receive(event, payload),
      changed: () => this.own && this.showState(this.own),
      own: (method, args) => this.background.call(method, args),
      tell: (machineId, projects) => this.background.tell("followMachine", machineId, projects),
      leave: (machineId, isLeft) => this.background.tell("leaveMachine", machineId, isLeft),
      pages: {
        perform: (order) => this.pages.perform(order),
        cancel: (orderId) => this.pages.cancel(orderId),
        release: (tabId) => this.pages.release(tabId),
        changed: () => this.showBrowsing(),
      },
      hangs: askAboutCore,
    });
    this.slow = new SlowLog(join(place.dataDir, "app.log"));
    this.updates = updaterOf(place.dataDir, (state) => this.send("update", state));
    this.background = new Background(place, {
      receive: (event, payload) => {
        if (event === "browserOrder") return void this.pages.perform(payload as Order);
        if (event === "browserCancel") return this.pages.cancel((payload as { id: string }).id);
        if (event === "browserAgents") return this.showBrowsing(payload as BrowserAgentsState);
        if (event === "browserRelease") return this.pages.release((payload as { tabId: string }).tabId);
        if (event === "state") return this.showState(payload as AppState);
        this.receive(event as keyof Events, payload as never);
      },
      lost: () => this.coreLost(),
      hangs: (problem) => askAboutCore(problem),
    });
  }

  /** The core has to be there before Electron starts the page, see `index.ts`. */
  async prepare(): Promise<{ state: AppState; kept: boolean }> {
    await takeLoginVariables(host.loginVariables, (message) => this.notices.tell(message));
    return this.background.start();
  }

  /** What a core tells the page, the own one or that of a server. */
  private receive<K extends keyof Events>(event: K, payload: Events[K]): void {
    if (event === "tabState") this.tabChanged(payload as Events["tabState"]);
    if (event === "problem") this.notices.tell((payload as Events["problem"]).message);
    else this.send(event, payload);
  }

  /** Everything the agents do in the browser, those of this computer and those of the servers. */
  private showBrowsing(own = this.browsing): void {
    this.browsing = own;
    const all = this.machines.browserAgents(own);
    this.pages.drivenNow(all.driven);
    this.send("browserAgents", all);
  }

  private showState(own: AppState): void {
    this.send("state", this.follow(own));
  }

  private follow(own: AppState): AppState {
    this.own = own;
    const state = this.machines.follow(own);
    applySettings(state);
    this.state = state;
    this.showColors(state);
    this.pages.follow(state);
    this.oneSound.follow(state, Date.now());
    this.updates.follow(state.settings.updateCheck);
    return state;
  }

  private showColors(state: AppState): void {
    colourTitleBar(this.window, state);
    desktop.prepareStart(this.dataDir, findTheme(state.settings, nativeTheme.shouldUseDarkColors).colors);
  }

  /** The user sees it in the window while working there. */
  private tabChanged(change: Events["tabState"]): void {
    if (change.state === "working") this.oneSound.drops(change.tabId, Date.now());
    const kind = alertKind(change);
    if (!kind || !this.state || this.stopping || this.window?.isFocused()) return;
    const { settings } = this.state;
    // Only a question: without the user that work does not go on.
    if (settings.taskbarFlash && kind === "asks") this.taskbar.flash();
    const alert = alertOf(this.state, change);
    const sound = settings[soundFor(kind)];
    const isHeard = sound !== "windows" || alert !== undefined;
    const isTaken = this.oneSound.isTaken(change.tabId, kind, isHeard ? sound : undefined, Date.now());
    if (alert) this.notify({ ...alert, silent: alert.silent || isTaken });
  }

  /** A click brings the user to the tab. */
  private notify({ tab, title, text, silent }: Alert): void {
    const notification = new Notification({ title, body: text, silent });
    // Only the newest one of a tab is true.
    this.shown.get(tab.id)?.close();
    this.shown.set(tab.id, notification);
    notification.on("click", () => {
      this.focus();
      // The focus may have been in a page of the browser, and the tab with the agent takes its place.
      this.window?.webContents.focus();
      void this.machines.call("setActiveTab", [tab.projectId, tab.id]);
    });
    notification.show();
  }

  open({ state, kept }: { state: AppState; kept: boolean }): void {
    this.follow(state);
    connect(
      {
        ...windowHandlers(
          () => this.window,
          async (projectId, path) => {
            if (this.machines.isAway(projectId)) throw new Error(t().machines.notHere);
            return this.background.placeOnDisk(projectId, path);
          },
          () => this.pageReady(),
        ),
        ...this.pages.handlers(),
        ...this.machines.handlers(),
        setBadge: (badge) => this.taskbar.setBadge(badge),
        ...updateHandlers(this.updates, () => {
          this.comesBack = true;
          app.quit();
        }),
        appFacts: async () => ({
          ...(await factsOf(app.getVersion(), dirname(process.execPath))),
          notes: await shippedNotes(),
        }),
        openLogs: async () => {
          const problem = await shell.openPath(this.dataDir);
          if (problem) throw new Error(problem);
        },
      },
      (method, args) => this.slow.watch(method, this.machines.call(method, args)),
      () => this.window,
    );
    this.window = openWindow(state, {
      closed: () => {
        this.window = undefined;
      },
      resized: (size) => this.background.tell("setWindow", size),
      crashed: () => {
        this.background.tell("windowLost");
        // It has no last words any more.
        this.pageReady();
        return !this.stopping;
      },
      recovered: () => this.notices.tell(t().app.windowAgain),
      mayEnd: () => {
        this.windowsEnds = Date.now() + END_REFUSED_MS;
        this.background.tell("mayEnd");
      },
      ending: () => {
        // Linux does not ask beforehand.
        this.windowsEnds = Date.now() + END_REFUSED_MS;
        this.background.tell("ending");
        this.machines.ending();
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, LAST_WORDS_MS);
      },
    });
    powerMonitor.on("resume", () => this.machines.wake());
    // Windows itself may turn dark or light.
    nativeTheme.on("updated", () => this.state && this.showColors(this.state));
    setTimeout(() => desktop.leadShortcuts(), SHORTCUTS_AFTER_MS).unref();
    this.notices.follow(this.window.webContents);
    this.slow.follow(this.window);
    this.taskbar.follow(this.window);
    this.pages.watch(this.window);
    if (kept) this.notices.tell(t().app.failed);
    void this.updates.lastUpdate.then((missing) => missing && this.notices.tell(missing));
  }

  focus(): void {
    // It is hidden while the app closes.
    if (!this.window || this.stopping || !wasShown(this.window)) return;
    if (this.window.isMinimized()) this.window.restore();
    if (!this.window.isVisible()) this.window.show();
    this.window.focus();
  }

  /** Ends every process of the core before the app itself ends. */
  stopOnQuit(): void {
    let stopped = false;
    app.on("before-quit", (event) => {
      if (stopped) return;
      event.preventDefault();
      if (this.stopping) return;
      this.stopping = true;
      this.window?.hide();
      // The user may start the app again before the old one is gone; that start must not be lost.
      let again = false;
      app.on("second-instance", () => {
        again = true;
      });
      this.lastWords()
        // Neither end may cut the other one off.
        .then(() => Promise.allSettled([this.background.quit(), this.closeMachines()]))
        .then((ends) => {
          for (const end of ends) {
            if (end.status === "rejected") dialog.showErrorBox(t().app.closedWithError, (end.reason as Error).message);
          }
        })
        .then(() => this.finishUpdate(again || this.comesBack))
        .finally(() => {
          stopped = true;
          app.quit();
          setTimeout(() => this.window?.destroy(), PAGE_CLOSES_MS);
        });
    });
    app.on("window-all-closed", () => app.quit());
  }

  private async closeMachines(): Promise<void> {
    const left = await this.machines.close();
    if (left.length > 0) dialog.showErrorBox(APP_NAME, t().machines.notStopped(left.join(", ")));
  }

  /** A new version that is ready gets into its place now. `starts`: the app comes back after its end. */
  private async finishUpdate(starts: boolean): Promise<void> {
    // The system may end the helper in the middle of its work. The next start finds the new version and goes on with it.
    const isEnd = this.windowsEnds > Date.now();
    const isLeft = isEnd
      ? starts
      : await this.updates.finish(starts).catch((error) => {
          console.error(error);
          return starts;
        });
    if (isLeft) await this.comeBack();
  }

  /** `relaunch` of Electron takes the way to other rights from the new app in Linux: no `sudo` in its terminals, no `pkexec`. */
  private async comeBack(): Promise<void> {
    if (isWindows(host.env)) app.relaunch();
    // The arguments of an app from the sources name its folder from the current one.
    else
      await startAfter(
        process.pid,
        process.execPath,
        process.argv.slice(1),
        app.isPackaged ? undefined : process.cwd(),
      );
  }

  /** The core gets what the page says before the request to end, so the state is saved with it. */
  private lastWords(): Promise<void> {
    return new Promise((resolve) => {
      const page = this.window?.webContents;
      // Nothing has been typed yet into a page that is being loaded, and a crashed one never answers.
      if (!page || page.isCrashed() || page.isLoadingMainFrame()) return resolve();
      this.pageReady = resolve;
      setTimeout(resolve, PAGE_ANSWERS_MS);
      this.send("closing", null);
    });
  }

  /** Everything that ran in the core is gone with it; a new one restores the tabs as after a failure of the app. */
  private coreLost(): void {
    console.error("The core has failed.");
    this.pages.coreLost();
    this.browsing = { driven: [], requests: [] };
    this.notices.hold();
    const again = () => void this.restart();
    const wait = this.windowsEnds - Date.now();
    if (wait > 0) setTimeout(again, wait);
    else again();
  }

  /** `problem`: why the last attempt has failed. */
  private async restart(problem?: Error): Promise<void> {
    if (this.stopping) return;
    if (this.crashes.tooOften()) {
      const { response } = await dialog.showMessageBox({
        type: "error",
        title: APP_NAME,
        message: t().app.coreFails,
        detail: t().app.coreNeeded(problem?.message ?? ""),
        buttons: [t().app.startAgain, t().app.closeApp],
      });
      if (response === 1) {
        app.quit();
        return;
      }
    }
    try {
      await this.background.start();
    } catch (error) {
      // It may also fail while it starts.
      console.error(error);
      return this.restart(error as Error);
    }
    if (!this.stopping) this.window?.webContents.reload();
  }
}
