import { beforeEach, expect, it, vi } from "vitest";
import type { FileContent, SaveResult } from "../../src/shared/api";
import type { FileTab } from "../../src/shared/types";

const { invoke } = vi.hoisted(() => {
  const invoke = vi.fn();
  vi.stubGlobal("window", {
    ade: { invoke },
    matchMedia: () => ({ matches: true }),
    ...{ setTimeout: () => 1, clearTimeout: () => undefined },
  });
  return { invoke };
});

import { changeText, isUnsaved, saveEdit, settleEdit, useEdits } from "../../src/renderer/files/edits";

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
