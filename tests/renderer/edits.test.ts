import { beforeEach, expect, it, vi } from "vitest";
import type { FileContent, SaveResult } from "../../src/shared/api";
import type { AppState, FileTab } from "../../src/shared/types";

const { invoke, kept } = vi.hoisted(() => {
  const invoke = vi.fn();
  const kept = new Map<string, string>();
  vi.stubGlobal("window", {
    ade: { invoke },
    matchMedia: () => ({ matches: true }),
    localStorage: {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, text: string) => kept.set(key, text),
      removeItem: (key: string) => kept.delete(key),
    },
    ...{ setTimeout: () => 1, clearTimeout: () => undefined },
  });
  return { invoke, kept };
});

import {
  changeText,
  forgetClosed,
  isUnsaved,
  keepEdits,
  openEditor,
  saveEdit,
  settleEdit,
  useEdits,
} from "../../src/renderer/files/edits";
import { useView } from "../../src/renderer/state";

const tab = { id: "t", kind: "file", projectId: "p", title: "a.txt" } as FileTab;
const fileWith = (text: string, version: string) => ({ kind: "text", text, version, editable: true }) as FileContent;
const before = fileWith("old", "1");
let saved: (result: SaveResult) => void;

beforeEach(() => {
  useEdits.setState({ edits: {}, open: {} });
  invoke.mockImplementation((method: string) =>
    method === "saveFile" ? new Promise((done) => (saved = done)) : Promise.resolve(null),
  );
});

const edit = () => useEdits.getState().edits.t;
const unsaved = () => isUnsaved(useEdits.getState(), tab);

it("is no change any more when the text is as it was", () => {
  changeText("t", "new", before);
  expect(unsaved()).toBe(true);
  changeText("t", "old", before);
  expect(edit()).toBeNull();
});

it("is still a change if the save has failed", async () => {
  changeText("t", "new", before);
  const saving = saveEdit(tab);
  saved(Promise.reject(new Error("no")) as never);
  await expect(saving).rejects.toThrow("no");
  expect(edit()).toMatchObject({ text: "new", version: "1" });
  expect(unsaved()).toBe(true);
});

it("keeps what the user takes back while the file is being saved", async () => {
  changeText("t", "new", before);
  const saving = saveEdit(tab);
  changeText("t", "old", before);
  saved({ status: "saved", version: "2" });
  await saving;
  // The file has the new text, so the old one is a change now.
  expect(edit()).toMatchObject({ text: "old", version: "2" });
  settleEdit("t", fileWith("new", "2"));
  expect(edit()).toMatchObject({ text: "old" });
  expect(unsaved()).toBe(true);
});

it("does not stay changed if nothing was saved and the user has taken the change back", async () => {
  changeText("t", "new", before);
  const saving = saveEdit(tab);
  changeText("t", "old", before);
  saved(Promise.reject(new Error("no")) as never);
  await expect(saving).rejects.toThrow("no");
  expect(edit()).toBeNull();
});

it("stays while the server of the file is out of reach, and is sent when it is back", async () => {
  const state = (tabs: FileTab[], more: Partial<AppState> = {}) =>
    ({ projects: [{ id: "p", env: "ssh:a" }], tabs, away: [], ...more }) as unknown as AppState;
  const drafts = () => invoke.mock.calls.filter(([method]) => method === "fileDraft").map(([, , draft]) => draft);
  forgetClosed(state([tab]));
  openEditor("t", true);
  invoke.mockClear();
  changeText("t", "typed", before);
  forgetClosed(state([], { away: ["a"] }));
  expect(edit()).toMatchObject({ text: "typed", version: "1" });
  expect(useEdits.getState().open.t).toBe(true);
  keepEdits();
  expect(drafts()).toEqual([]);
  forgetClosed(state([tab]));
  expect(drafts()).toEqual([{ text: "typed", version: "1" }]);
  // Really closed, and later with the whole project.
  forgetClosed(state([]));
  expect(edit()).toBeUndefined();
  forgetClosed(state([tab]));
  changeText("t", "typed", before);
  forgetClosed(state([], { away: ["a"] }));
  forgetClosed(state([], { projects: [] }));
  expect(edit()).toBeUndefined();
});

it("comes back from an earlier window that could not send it", () => {
  kept.set("unsent:file:left", JSON.stringify({ server: "a", content: { text: "typed", version: "1" } }));
  forgetClosed({ projects: [{ id: "p", env: "ssh:a" }], tabs: [{ ...tab, id: "left" }] } as unknown as AppState);
  expect(useEdits.getState()).toMatchObject({
    edits: { left: { text: "typed", version: "1" } },
    open: { left: true },
  });
  expect(invoke).not.toHaveBeenCalledWith("readDraft", "left");
});

it("stays also if nothing was told between the start of the page and the cut", () => {
  const projects = [{ id: "p", env: "ssh:a" }];
  const late = { ...tab, id: "late" };
  useView.setState({ app: { projects, tabs: [late] } as unknown as AppState });
  changeText("late", "typed", before);
  forgetClosed({ projects, tabs: [], away: ["a"] } as unknown as AppState);
  expect(useEdits.getState().edits.late).toMatchObject({ text: "typed" });
  useView.setState({ app: null });
});

it("is sent again if it did not arrive before the connection broke", async () => {
  const state = (tabs: FileTab[], away: string[]) =>
    ({ projects: [{ id: "p", env: "ssh:a" }], tabs, away }) as unknown as AppState;
  forgetClosed(state([tab], []));
  changeText("t", "typed", before);
  invoke.mockImplementation(() => Promise.reject(new Error("A is not connected.")));
  keepEdits();
  await Promise.resolve();
  forgetClosed(state([], ["a"]));
  invoke.mockReset().mockResolvedValue(null);
  forgetClosed(state([tab], []));
  expect(invoke).toHaveBeenCalledWith("fileDraft", "t", { text: "typed", version: "1" });
});
