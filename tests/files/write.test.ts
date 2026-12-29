import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readContent } from "../../src/main/files/browse";
import { Drafts } from "../../src/main/files/drafts";
import { likeBefore, writeContent } from "../../src/main/files/write";
import { EditDesk } from "../../src/main/ipc/edits";
import { Store } from "../../src/main/store";
import type { FileTab, Project } from "../../src/shared/types";

const BOM = "\ufeff";
let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "ade-write-"));
});
afterEach(() => rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

const place = (name: string) => join(folder, name);
const put = (name: string, content: string | Buffer) => writeFileSync(place(name), content);
const get = (name: string) => readFileSync(place(name), "utf8");
const read = (name: string) => readContent("win", folder, name);
const save = (name: string, text: string, version: string | null) => writeContent("win", folder, name, text, version);

describe("likeBefore", () => {
  it("keeps the line ends of the file, also for new lines", () => {
    expect(likeBefore("a\r\nb\r\n", "a\nx\nb\n")).toBe("a\r\nx\r\nb\r\n");
    expect(likeBefore("a\nb\n", "a\nx\nb\n")).toBe("a\nx\nb\n");
    expect(likeBefore("a\rb\r", "a\rb\rc\r")).toBe("a\rb\rc\r");
  });

  it("leaves the lines alone that have not changed, also if their ends differ", () => {
    expect(likeBefore("a\r\nb\nc\r\nd\r\n", "a\nb\nC\nd\n")).toBe("a\r\nb\nC\r\nd\r\n");
    expect(likeBefore("a\r\nb\n", "a\nb\n")).toBe("a\r\nb\n");
  });

  it("leaves lines between two changes alone too, also if their number has changed", () => {
    expect(likeBefore("a\r\nb\nc\r\nd\r\n", "A\nb\nc\nD\n")).toBe("A\r\nb\nc\r\nD\r\n");
    expect(likeBefore("a\r\nb\nc\r\nd\r\n", "x\na\nb\nc\ny\nd\nz\n")).toBe("x\r\na\r\nb\nc\r\ny\r\nd\r\nz\r\n");
    expect(likeBefore("a\r\nb\nc\r\nd\r\ne\r\n", "b\nd\nE\n")).toBe("b\nd\r\nE\r\n");
    expect(likeBefore("\r\na\r\n\nb\r\n\r\n", "\nA\n\nB\n\n")).toBe("\r\nA\r\n\nB\r\n\r\n");
    // The same, and a line was added at another place.
    const [mixed, more] = ["one\r\n\ntwo\r\nx\r\n\ny\r\n", "one!\n\ntwo!\nx\n\ny\nnew\n"];
    expect(likeBefore(mixed, more)).toBe("one!\r\n\ntwo!\r\nx\r\n\ny\r\nnew\r\n");
    expect(likeBefore("a\r\n}\nb\r\n}\nc\r\n", "A\n}\nB\n}\nC\nD\n")).toBe("A\r\n}\nB\r\n}\nC\r\nD\r\n");
    // One line was added and another one is gone.
    expect(likeBefore("}\n}\r\nend\r\n", "// new\n}\n}\n")).toBe("// new\r\n}\n}\r\n");
    expect(likeBefore("b\nb\r\na\n", "N\nb\nb\n")).toBe("N\nb\nb\r\n");
    // The last line was moved to the start.
    expect(likeBefore("a\r\nb\nc\r\nd\n", "d\na\nb\nc\n")).toBe("d\na\r\nb\nc\r\n");
    // The same line stands there more than once.
    expect(likeBefore("a\r\n}\nb\r\n}\nc\r\n", "A\n}\nb\n}\nC\n")).toBe("A\r\n}\nb\r\n}\nC\r\n");
  });

  it("leaves equal lines alone where only lines around them were changed", () => {
    expect(likeBefore("}\r\n}\n}\nend\n", "x\n}\ny\nend\n")).toBe("x\n}\ny\nend\n");
    expect(likeBefore("a\r\na\na\nb\n", "N\na\nM\nb\n")).toBe("N\na\nM\nb\n");
    // Also if a line was added somewhere else.
    expect(likeBefore("}\r\n}\n}\nend\nlast\n", "x\n}\ny\nend\nnew\nlast\n")).toBe("x\n}\ny\nend\nnew\nlast\n");
  });

  it("does not take long for a long file", () => {
    const lines = Array.from({ length: 60_000 }, (_, index) => `${index % 7}`);
    const before = lines.join("\n");
    const after = ["new", ...lines.filter((_, index) => index % 1000 !== 5), "end"].join("\n");
    const started = performance.now();
    expect(likeBefore(before, after)).toBe(after);
    expect(performance.now() - started).toBeLessThan(1500);
  });

  it("adds or takes away a line end only where the user has", () => {
    expect(likeBefore("a\r\nb", "a\nb")).toBe("a\r\nb");
    expect(likeBefore("a\r\nb", "a\nb\n")).toBe("a\r\nb\r\n");
    expect(likeBefore("a\r\nb\r\n", "a\nb")).toBe("a\r\nb");
    expect(likeBefore("a\r\n", "")).toBe("");
    expect(likeBefore("", "a\nb\n")).toBe("a\nb\n");
  });

  it("keeps the sign at the start of the file", () => {
    expect(likeBefore(`${BOM}a\n`, "b\n")).toBe(`${BOM}b\n`);
  });
});

describe("a text file", () => {
  it("is written as it was read, but for the change", async () => {
    put("a.txt", `${BOM}one\r\ntwo\r\n`);
    const { text, version, editable } = await read("a.txt");
    expect({ text, editable }).toEqual({ text: "one\r\ntwo\r\n", editable: true });
    const result = await save("a.txt", "one\n2\n", version ?? "");
    expect(get("a.txt")).toBe(`${BOM}one\r\n2\r\n`);
    expect(result).toEqual({ status: "saved", version: (await read("a.txt")).version });
  });

  it("stays as it is if it would become longer than the app can show", async () => {
    put("a.txt", "a\r\n".repeat(300_000));
    const { version, editable } = await read("a.txt");
    expect(editable).toBe(true);
    // The text itself is short enough, but not with the line ends of the file.
    await expect(save("a.txt", "a\n".repeat(340_000), version ?? "")).rejects.toThrow("longer than 1 MB");
    expect((await read("a.txt")).version).toBe(version);
    // One that is gone is not made for nothing.
    await expect(save("gone.txt", "a".repeat(1_000_001), null)).rejects.toThrow("longer than 1 MB");
    expect(existsSync(place("gone.txt"))).toBe(false);
  });

  it("stays the same file: it keeps its other names", async () => {
    put("a.txt", "a long text\n");
    linkSync(place("a.txt"), place("b.txt"));
    await save("a.txt", "b\n", (await read("a.txt")).version ?? "");
    expect(get("b.txt")).toBe("b\n");
    expect(statSync(place("b.txt")).nlink).toBe(2);
  });

  it("is not overwritten if it has changed or gone meanwhile, until the user says so", async () => {
    put("a.txt", "one\r\n");
    const version = (await read("a.txt")).version ?? "";
    put("a.txt", "other\r\n");
    expect(await save("a.txt", "mine\n", version)).toEqual({ status: "changed" });
    expect(get("a.txt")).toBe("other\r\n");
    expect((await save("a.txt", "mine\n", null)).status).toBe("saved");
    expect(get("a.txt")).toBe("mine\r\n");
    rmSync(place("a.txt"));
    expect(await save("a.txt", "mine\n", version)).toEqual({ status: "changed" });
    expect((await save("a.txt", "mine\n", null)).status).toBe("saved");
    expect(get("a.txt")).toBe("mine\n");
  });

  it("cannot be edited if its bytes would not come back", async () => {
    put("old.txt", Buffer.from([0xcf, 0xf0, 0xe8, 0x0a]));
    expect(await read("old.txt")).toMatchObject({ kind: "text", editable: false });
    put("late.txt", Buffer.concat([Buffer.alloc(9000, 65), Buffer.from([0])]));
    expect(await read("late.txt")).toMatchObject({ kind: "text", editable: false });
  });

  it("is not written if it is too long, a folder or on another computer", async () => {
    put("a.txt", "a");
    await expect(save("a.txt", "я".repeat(600_000), null)).rejects.toThrow("longer than 1 MB");
    expect(get("a.txt")).toBe("a");
    mkdirSync(place("sub"));
    await expect(save("sub", "x", null)).rejects.toThrow("Could not write the file");
    await expect(save("\\\\server\\share\\a.txt", "x", null)).rejects.toThrow("Network path not opened");
    // Needs the developer mode of Windows. A name with `.invalid` never exists.
    symlinkSync("\\\\ade-test.invalid\\share", place("far"), "dir");
    await expect(save("far\\a.txt", "x", null)).rejects.toThrow("Network path not opened");
  });
});

describe("EditDesk", () => {
  const start = () => {
    const store = new Store(place("data"), () => undefined);
    const tab: FileTab = { id: "t", projectId: "p", kind: "file", title: "a.txt", path: "a.txt" };
    store.update((state) => {
      state.projects.push({ id: "p", env: "win", path: folder } as Project);
      state.tabs.push(tab, { ...tab, id: "d", kind: "diff", commit: null });
    });
    const drafts = new Drafts(place("drafts"));
    const desk = new EditDesk(store, drafts);
    return { store, drafts, desk, ...desk.handlers() };
  };
  const draft = { text: "mine", version: "v" };

  it("writes the file of the tab and nothing else", async () => {
    put("a.txt", "one");
    const { store, saveFile } = start();
    await saveFile("t", "two", null);
    expect(get("a.txt")).toBe("two");
    expect(() => saveFile("d", "x", null)).toThrow("This is not a file");
    expect(() => saveFile("..\\state", "x", null)).toThrow("Tab not found");
    store.flush();
  });

  it("keeps a changed text for the next start and marks the tab", () => {
    const { store, drafts, desk, fileDraft, readDraft } = start();
    expect(readDraft("t")).toBeNull();
    fileDraft("t", draft);
    expect(store.tab("t")).toMatchObject({ unsaved: true });
    expect(new Drafts(place("drafts")).read("t")).toEqual(draft);
    fileDraft("t", null);
    expect(store.tab("t")).not.toHaveProperty("unsaved");
    expect(readDraft("t")).toBeNull();
    fileDraft("t", draft);
    desk.closed("t");
    expect(drafts.read("t")).toBeNull();
    expect(() => fileDraft("../x", draft)).toThrow("Tab not found");
    store.flush();
  });

  it("does not fail over a damaged draft", () => {
    const { store, drafts } = start();
    drafts.save("t", draft);
    put("drafts\\t.json", '{"text":');
    expect(drafts.read("t")).toBeNull();
    store.flush();
  });
});
