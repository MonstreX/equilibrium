import { beforeEach, describe, expect, it, vi } from "vitest";

const { page, tell } = vi.hoisted(() => {
  const listeners: [event: string, listener: (payload: unknown) => void][] = [];
  const page = { focused: true, onFocus: () => undefined as unknown, calls: [] as unknown[][] };
  vi.stubGlobal("window", {
    ade: {
      invoke: async (...args: unknown[]) => page.calls.push(args),
      on: (event: string, listener: (payload: unknown) => void) => listeners.push([event, listener]),
    },
    addEventListener: (_event: string, listener: () => unknown) => {
      page.onFocus = listener;
    },
    setTimeout: (run: () => void, ms: number) => setTimeout(run, ms),
  });
  vi.stubGlobal("document", { hasFocus: () => page.focused });
  const tell = (event: string, payload: unknown) => {
    for (const [name, listener] of listeners) if (name === event) listener(payload);
  };
  return { page, tell };
});

import { useView } from "../../src/renderer/state";
import { badgeOf } from "../../src/renderer/status/badge";
import { connectFinished, useFinished } from "../../src/renderer/status/finished";
import { connectSounds, play } from "../../src/renderer/status/sound";
import { samplesOf } from "../../src/renderer/status/tones";
import { RECORDED, SOUNDS, type SoundId } from "../../src/shared/alerts";
import { DEFAULT_SETTINGS } from "../../src/shared/defaults";
import type { AppState, Tab, TabState } from "../../src/shared/types";

const RATE = 48_000;
/** The waves that were played, by their number of samples. */
const heard: string[] = [];
const names = new Map(SOUNDS.map((id) => [samplesOf(id, RATE).length, id]));
class FakeContext {
  sampleRate = RATE;
  createBuffer = (_channels: number, length: number) => {
    heard.push(names.get(length) ?? "unknown");
    return { copyToChannel: () => undefined };
  };
}
class FakeNode {
  connect = () => this;
  start = () => undefined;
}
vi.stubGlobal("AudioContext", FakeContext);
vi.stubGlobal("AudioBufferSourceNode", FakeNode);
vi.stubGlobal("GainNode", FakeNode);

const chat = (id: string, projectId = "p"): Tab => ({ id, projectId, title: id, kind: "chat", provider: "claude" });
const shell: Tab = { id: "shell", projectId: "p", title: "", kind: "terminal", shell: "cmd" };
const settings = { ...DEFAULT_SETTINGS, soundAsk: "glass" as SoundId, soundDone: "harp" as SoundId };
const app = {
  projects: [{ id: "p" }, { id: "q" }],
  tabs: [chat("open"), chat("other"), chat("far", "q"), shell],
  activeProjectId: "p",
  activeTabs: { p: "open", q: "far" },
  settings,
} as unknown as AppState;

/** As the core tells it: the state of the window follows. */
function change(tabId: string, state: TabState, acted = true): void {
  tell("tabState", { tabId, state, acted });
  useView.setState(({ tabStates }) => ({ tabStates: { ...tabStates, [tabId]: state } }));
}

vi.useFakeTimers();
connectFinished();
connectSounds();

beforeEach(() => {
  page.focused = true;
  vi.runAllTimers();
  heard.length = 0;
  useFinished.setState({ tabs: [] });
  useView.setState({ app, tabStates: {} });
});

describe("a sound", () => {
  const soundsAfter = (...changes: [string, TabState, boolean?][]) => {
    for (const one of changes) change(...one);
    vi.runAllTimers();
    return heard.splice(0);
  };

  it("tells of a question, a failure and an end in a tab that is not in front of the user", () => {
    expect(soundsAfter(["other", "attention"])).toEqual(["glass"]);
    expect(soundsAfter(["other", "error"])).toEqual(["glass"]);
    expect(soundsAfter(["other", "idle"])).toEqual(["harp"]);
    expect(soundsAfter(["far", "background"])).toEqual(["harp"]);
  });

  it("is not made for a project that was put aside meanwhile", () => {
    change("far", "idle");
    const projects = app.projects.map((project) => ({ ...project, inactive: project.id === "q" }));
    useView.setState({ app: { ...app, projects } });
    vi.runAllTimers();
    expect(heard).toEqual([]);
  });

  it("is not made for the tab the user looks at, unless the window has no focus", () => {
    expect(soundsAfter(["open", "attention"], ["open", "idle"])).toEqual([]);
    page.focused = false;
    expect(soundsAfter(["open", "idle"])).toEqual(["harp"]);
  });

  it("is made once for all that comes within a moment, and the question wins", () => {
    expect(soundsAfter(["other", "idle"], ["far", "attention"], ["other", "exited"])).toEqual(["glass"]);
  });

  it("is not made for what no agent has done, for closed tabs and for work that goes on at once", () => {
    expect(soundsAfter(["other", "idle", false], ["gone", "idle"])).toEqual([]);
    expect(soundsAfter(["other", "idle"], ["other", "working"])).toEqual([]);
  });

  it("is not made if the user wants none or leaves it to Windows", () => {
    useView.setState({ app: { ...app, settings: { ...settings, soundAsk: "none", soundDone: "windows" } } });
    expect(soundsAfter(["other", "attention"])).toEqual([]);
    expect(soundsAfter(["other", "idle"])).toEqual([]);
  });
});

it("counts out sounds that begin and end softly and are never too loud", () => {
  for (const id of SOUNDS) {
    const samples = samplesOf(id, RATE);
    const peak = samples.reduce((most, one) => Math.max(most, Math.abs(one)), 0);
    expect(peak, id).toBeCloseTo(0.8, 2);
    expect(Math.abs(samples[0]), id).toBeLessThan(0.01);
    expect(Math.abs(samples[samples.length - 1]), id).toBeLessThan(0.01);
    expect(samples.length / RATE, id).toBeLessThan(3);
  }
});

it("has a file for every sound of the set, and plays it as loud as the settings say", () => {
  const files: string[] = [];
  class FakeAudio {
    volume = 1;
    constructor(private readonly file: string) {}
    async play() {
      files.push(`${this.file} ${this.volume}`);
    }
  }
  vi.stubGlobal("Audio", FakeAudio);
  for (const id of RECORDED) play(id, 50);
  expect(files).toEqual(RECORDED.map((id) => expect.stringMatching(new RegExp(`/${id}\\.ogg.* 0\\.25$`))));
});

describe("the sign in the taskbar", () => {
  const sign = (states: Record<string, TabState>, finished: string[] = [], taskbarBadge = true) =>
    badgeOf({ app: { ...app, settings: { ...settings, taskbarBadge } }, tabStates: states }, finished);

  it("counts the questions of all projects, and without one the answers nobody has read", () => {
    expect(sign({ open: "attention", far: "attention", shell: "attention" }, ["other"])).toEqual({
      ...{ state: "attention", count: 2 },
    });
    expect(sign({ open: "working" }, ["other", "far", "shell", "gone"])).toEqual({ state: "finished", count: 2 });
  });

  it("is not there if nothing wants the user, or without the setting", () => {
    expect(sign({ open: "working", other: "background", far: "error" })).toBeNull();
    expect(sign({ open: "attention" }, ["other"], false)).toBeNull();
    expect(badgeOf({ app: null, tabStates: {} }, [])).toBeNull();
  });
});

it("takes the start of an agent for no answer, but the end after a question about a site for one", () => {
  change("other", "working");
  change("other", "idle", false);
  expect(useFinished.getState().tabs).toEqual([]);
  change("other", "working");
  change("other", "attention");
  change("other", "idle", false);
  expect(useFinished.getState().tabs).toEqual(["other"]);
  // An agent that had answered before and only asks for something in the background.
  change("far", "background", false);
  change("far", "attention");
  change("far", "background", false);
  expect(useFinished.getState().tabs).toEqual(["other"]);
});

it("remembers during a question of a resting agent that its answer is unread", () => {
  const unread = () => useFinished.getState().tabs;
  change("far", "working");
  change("far", "background");
  expect(unread()).toEqual(["far"]);
  change("far", "attention");
  expect(unread()).toEqual([]);
  change("far", "background", false);
  expect(unread()).toEqual(["far"]);
  // The user has looked at the tab while it asked.
  change("far", "attention");
  useView.setState({ app: { ...app, activeProjectId: "q", activeTabs: { ...app.activeTabs, q: "far" } } });
  useView.setState({ app });
  change("far", "background", false);
  expect(unread()).toEqual([]);
});

it("marks the answer of a turn that began and ended during a question", () => {
  change("far", "background", false);
  change("far", "attention");
  change("far", "attention", false);
  change("far", "idle", false);
  expect(useFinished.getState().tabs).toEqual([]);
  change("far", "idle");
  expect(useFinished.getState().tabs).toEqual(["far"]);
  // The window was opened during the question.
  useView.setState({ tabStates: { other: "attention" } });
  change("other", "idle", false);
  change("other", "idle");
  expect(useFinished.getState().tabs).toEqual(["far", "other"]);
});

it("keeps an answer in the open tab as unread until the window has the focus", () => {
  change("open", "working");
  page.focused = false;
  change("open", "idle");
  expect(useFinished.getState().tabs).toEqual(["open"]);
  page.focused = true;
  page.onFocus();
  expect(useFinished.getState().tabs).toEqual([]);
  // With the focus it is seen at once.
  change("open", "working");
  change("open", "idle");
  expect(useFinished.getState().tabs).toEqual([]);
});
