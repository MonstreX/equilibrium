import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NO_PROJECT } from "@shared/accounts";
import { aboutAgent, PROVIDERS, setOwnAgents } from "@shared/agents";
import { chatWidthOf } from "@shared/chat-look";
import { DEFAULT_SETTINGS } from "@shared/defaults";
import { ownProjects } from "@shared/machines";
import { withoutZoom } from "@shared/sections";
import { knownLanguage, setLanguage, t } from "@shared/texts";
import { translateNames } from "@shared/texts/names";
import type { AppState, Settings } from "@shared/types";
import { patiently } from "./patiently";
import { STATE_FORMAT } from "./state-format";

const EMPTY: AppState = {
  format: STATE_FORMAT,
  open: false,
  projects: [],
  groups: [],
  accounts: [],
  tabs: [],
  activeProjectId: null,
  activeTabs: {},
  settings: DEFAULT_SETTINGS,
  window: { width: 1360, height: 860, maximized: false },
  limits: {},
  searched: [],
  skippedSystems: [],
  newPlaces: {},
  pastUses: [],
  chains: [],
  agentChoices: {},
};

/** The state in a file, `null` if there is no file, or `"broken"`. */
function readState(file: string): AppState | null | "broken" {
  if (!existsSync(file)) return null;
  return parseState(patiently(() => readFileSync(file, "utf8")));
}

/** From here on the app speaks the language of the user, also about what is wrong with the state. */
function speak(state: AppState): void {
  setLanguage(state.settings.language);
  setOwnAgents(state.settings.ownAgents);
  translateNames(state);
}

/** What the settings of earlier versions had. */
interface Earlier {
  sidebarsSwapped?: boolean;
}

/**
 * Until 1.1.2027 the bars of the limits stood everywhere, and a message waited for the end of the answer. Now the bars are
 * below the icons, and the agent takes a message at its next step, as in a terminal. What was before comes back only by choice.
 */
const newDefaults = (settings: Partial<Settings>): Partial<Settings> =>
  settings.usageOnIcons === undefined ? { usageInProjects: false, usageInTabs: false, duringWork: "answer" } : {};

/** Until 30.12.2026 new chats had only a choice of their permissions, in a setting for each agent. It goes out of `settings`. */
function takeModes(settings: Record<string, unknown>): Settings["newChats"] {
  const newChats: Settings["newChats"] = {};
  for (const provider of PROVIDERS) {
    const { formerMode } = aboutAgent(provider);
    if (!formerMode) continue;
    const permissionMode = settings[formerMode];
    delete settings[formerMode];
    if (typeof permissionMode === "string" && permissionMode) newChats[provider] = { permissionMode };
  }
  return newChats;
}

function parseState(text: string): AppState | "broken" {
  try {
    const saved = JSON.parse(text) as Partial<AppState>;
    if (!Array.isArray(saved.projects) || !Array.isArray(saved.tabs)) return "broken";
    const language = knownLanguage(saved.settings?.language);
    // Until 27.12.2026 the panels could only change their sides.
    const { sidebarsSwapped, ...rest }: Partial<Settings> & Earlier = saved.settings ?? {};
    const newChats = takeModes(rest);
    const settings = withoutZoom(rest);
    settings.newChats ??= newChats;
    settings.chatWidth = chatWidthOf(settings.chatWidth);
    // Until 28.12.2026 it was only on or off.
    if (typeof settings.confirmClose === "boolean") settings.confirmClose = settings.confirmClose ? "always" : "never";
    const { arrangement = sidebarsSwapped ? "files-main-projects" : DEFAULT_SETTINGS.arrangement } = settings;
    return {
      ...structuredClone(EMPTY),
      ...saved,
      format: STATE_FORMAT,
      // The login has ended with the app.
      tabs: saved.tabs.filter(({ projectId }) => projectId !== NO_PROJECT),
      settings: { ...DEFAULT_SETTINGS, ...settings, ...newDefaults(settings), language, arrangement },
    };
  } catch {
    return "broken";
  }
}

/**
 * The app's own state in one JSON file, with the one before it as a copy. Conversations stay in the agents' files.
 */
export class Store {
  state: AppState;
  /** What the user should know about the last run, if anything. */
  readonly notice: string | null;
  private readonly file: string;
  private readonly copy: string;
  private timer: NodeJS.Timeout | undefined;
  private copyFailed = false;
  /** Unreadable files that another program holds, with their new places. Nothing is saved until they are moved. */
  private inTheWay: { file: string; place: string }[] = [];

  constructor(
    dir: string,
    private readonly onChange: (state: AppState) => void,
    private readonly onProblem: (message: string) => void = () => undefined,
  ) {
    mkdirSync(dir, { recursive: true });
    this.file = join(dir, "state.json");
    this.copy = join(dir, "state.previous.json");
    const { state, notice } = this.load();
    this.state = { ...state, open: true };
    this.notice = notice;
  }

  private load(): { state: AppState; notice: string | null } {
    let unreadable: unknown;
    let main: AppState | null | "broken";
    try {
      main = readState(this.file);
    } catch (error) {
      unreadable = error;
      main = "broken";
    }
    if (main !== null && main !== "broken") {
      speak(main);
      return { state: main, notice: main.open ? t().app.lastRunFailed : null };
    }
    const previous = readState(this.copy);
    // The file may be good and only out of reach, so without a copy the app does not begin a new one in its place.
    if (unreadable && (previous === null || previous === "broken")) throw unreadable;
    if (previous !== null && previous !== "broken") speak(previous);
    // Unreadable files are kept, and out of the way of the next save.
    const kept = [this.file, this.copy].map((file, index) => {
      if ([main, previous][index] !== "broken") return "";
      const place = `${file}.broken-${Date.now()}`;
      try {
        patiently(() => renameSync(file, place));
        return ` ${t().state.damaged(place)}`;
      } catch (error) {
        this.inTheWay.push({ file, place });
        return ` ${t().state.inUse(file, (error as Error).message)}`;
      }
    });
    if (previous !== null && previous !== "broken") {
      return { state: previous, notice: `${t().state.previous}${kept.join("")}` };
    }
    const broken = main === "broken" || previous === "broken";
    return {
      state: structuredClone(EMPTY),
      notice: broken ? `${t().state.empty}${kept.join("")}` : null,
    };
  }

  update(change: (state: AppState) => void): void {
    change(this.state);
    this.onChange(this.state);
    this.timer ??= setTimeout(() => this.save(), 300);
  }

  /** Saves at once, for the case that this process is ended soon. After an error it tries again by itself. */
  saveNow(): void {
    this.save();
  }

  private save(failures = 0): void {
    try {
      this.flush();
    } catch (error) {
      if (failures === 2) this.onProblem(t().state.notSaved((error as Error).message));
      this.timer = setTimeout(() => this.save(failures + 1), 1000);
    }
  }

  /** The end begins, and much can go wrong on its way. `flushAtQuit` tells the user if nothing can be saved. */
  saveBeforeQuit(): void {
    this.state.open = false;
    try {
      this.flush();
    } catch (error) {
      console.error(error);
    }
  }

  /** The last chance to save. The next start will know that nothing has failed. */
  flushAtQuit(): void {
    this.state.open = false;
    patiently(() => this.flush());
  }

  flush(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    for (const { file, place } of this.inTheWay) if (existsSync(file)) renameSync(file, place);
    this.inTheWay = [];
    const temporary = `${this.file}.tmp`;
    // Without `flush` a power failure may leave a file of the right length with nothing in it.
    writeFileSync(temporary, JSON.stringify(this.state, null, 2), { flush: true });
    const problem = this.copyPrevious();
    renameSync(temporary, this.file);
    if (problem && !this.copyFailed) this.onProblem(t().state.copyNotSaved(problem.message));
    this.copyFailed = problem !== null;
  }

  /** The copy is only for bad days, so without it the state itself is saved all the same. */
  private copyPrevious(): Error | null {
    try {
      if (existsSync(this.file)) copyFileSync(this.file, this.copy);
      return null;
    } catch (error) {
      return error as Error;
    }
  }

  /** One of a server is only in the list: everything in it belongs to the core there. */
  project(id: string) {
    const project = ownProjects(this.state.projects).find((p) => p.id === id);
    if (!project) throw new Error(t().common.projectNotFound);
    return project;
  }

  tab(id: string) {
    const tab = this.state.tabs.find((t) => t.id === id);
    if (!tab) throw new Error(t().common.tabNotFound);
    return tab;
  }

  account(id: string) {
    const account = this.state.accounts.find((a) => a.id === id);
    if (!account) throw new Error(t().common.accountNotFound);
    return account;
  }
}
