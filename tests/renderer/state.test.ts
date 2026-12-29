import { beforeEach, expect, it, vi } from "vitest";

type Listener = (payload: unknown) => void;
const { invoke, listeners, answers } = vi.hoisted(() => {
  const answers: ((failed?: boolean) => void)[] = [];
  const listeners = new Map<string, (payload: unknown) => void>();
  const invoke = vi.fn(
    (method: string) =>
      new Promise((resolve, reject) => {
        if (method === "updateSettings")
          answers.push((failed) => (failed ? reject(new Error("not saved")) : resolve(undefined)));
      }),
  );
  const on = (event: string, listener: (payload: unknown) => void) => listeners.set(event, listener);
  vi.stubGlobal("window", { ade: { invoke, on }, setTimeout, clearTimeout });
  vi.stubGlobal("document", { documentElement: {} });
  return { invoke, listeners, answers };
});

import { changeSettings, connectState, settingsNow, useView } from "../../src/renderer/state";
import { keepSizes } from "../../src/renderer/terminal/pane-actions";
import { DEFAULT_SETTINGS } from "../../src/shared/defaults";
import type { AppState, Settings } from "../../src/shared/types";

const tell = (settings: Partial<Settings>) =>
  (listeners.get("state") as Listener)({
    ...({ projects: [], tabs: [], settings: { ...DEFAULT_SETTINGS, ...settings } } as unknown as AppState),
  });

connectState();
beforeEach(() => {
  answers.length = 0;
  invoke.mockClear();
  useView.setState({ errors: [] });
  tell({});
});

it("keeps a change that the core has not got yet when an older state comes", async () => {
  changeSettings({ rightHidden: true });
  changeSettings({ leftHidden: true });
  changeSettings({ leftHidden: false });
  // The core has told this before it has got the last two.
  tell({ rightHidden: true, uiFontSize: 17 });
  expect(settingsNow()).toMatchObject({ rightHidden: true, leftHidden: false, uiFontSize: 17 });
  tell({ rightHidden: true, leftHidden: true });
  expect(settingsNow().leftHidden).toBe(false);
  for (const answer of answers) answer();
  await vi.waitFor(() => {
    // After the answers only the core counts.
    tell({ leftHidden: true });
    expect(settingsNow()).toMatchObject({ rightHidden: false, leftHidden: true });
  });
});

it("does not hold on to a change that the core has refused", async () => {
  changeSettings({ leftHidden: true });
  answers[0](true);
  await vi.waitFor(() => expect(useView.getState().errors).toEqual(["not saved"]));
  expect(settingsNow().leftHidden).toBe(false);
});

it("keeps the other changes, and what the core has told meanwhile, after a refusal", async () => {
  changeSettings({ leftHidden: true });
  changeSettings({ rightHidden: true });
  tell({ uiFontSize: 17 });
  answers[0](true);
  await vi.waitFor(() => expect(useView.getState().errors).toEqual(["not saved"]));
  expect(settingsNow()).toMatchObject({ leftHidden: false, rightHidden: true, uiFontSize: 17 });
  answers[1]();
});

it("does not let an older change cover a newer one that was answered first", async () => {
  changeSettings({ searchTexts: false });
  changeSettings({ searchTexts: true });
  answers[1]();
  await new Promise((done) => setTimeout(done));
  tell({ searchTexts: true });
  expect(settingsNow().searchTexts).toBe(true);
  answers[0]();
  await vi.waitFor(() => {
    tell({ searchTexts: false });
    expect(settingsNow().searchTexts).toBe(false);
  });
});

it("follows the core again when a slow change is answered that has held back others", async () => {
  changeSettings({ searchTexts: false });
  changeSettings({ leftHidden: true });
  answers[1]();
  await new Promise((done) => setTimeout(done));
  // Something else has changed it since.
  tell({ searchTexts: false, leftHidden: false });
  answers[0]();
  await vi.waitFor(() => expect(settingsNow()).toMatchObject({ searchTexts: false, leftHidden: false }));
});

it("keeps the sizes of panes until the core has got them, with its other news about the tab", () => {
  const tab = {
    id: "a",
    kind: "terminal",
    title: "old",
    panes: { side: "right", share: 0.5, first: "a", second: "b" },
  };
  const news = (title: string) =>
    (listeners.get("state") as Listener)({ projects: [], tabs: [{ ...tab, title }], settings: DEFAULT_SETTINGS });
  news("old");
  keepSizes("a", [], 0.8);
  news("new");
  expect(useView.getState().app?.tabs).toMatchObject([{ title: "new", panes: { share: 0.8 } }]);
});
