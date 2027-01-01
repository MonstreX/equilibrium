import { mkdtempSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AcpReader } from "../../src/main/agents/acp/reader";
import { ClaudeReader } from "../../src/main/agents/claude/reader";
import { CodexReader } from "../../src/main/agents/codex/reader";
import { Copies, LARGEST_COPY } from "../../src/main/chat/copies";
import { Looks } from "../../src/main/chat/looks";
import { forWindow } from "../../src/main/chat/opened";
import { createShowServer } from "../../src/main/chat/show-tools";
import { namedPictures, shownBy, shownCopy, shownNote } from "../../src/shared/pictures";
import { setLanguage } from "../../src/shared/texts";
import type { ChatItem } from "../../src/shared/types";

setLanguage("en");

const png = { mediaType: "image/png" as const, base64: "AAAA" };
const urlOf = (data: string, type = "image/png") => `data:${type};base64,${Buffer.from(data).toString("base64")}`;
type ToolItem = Extract<ChatItem, { type: "tool" }>;
const tool = (name: string, input: ToolItem["input"] = {}, more: Partial<ToolItem> = {}): ToolItem => ({
  ...{ id: "t", type: "tool", name, input, status: "done" },
  ...more,
});

describe("the pictures of results", () => {
  const message = (value: object) => ({ parent_tool_use_id: null, uuid: "u", session_id: "s", ...value }) as never;

  it("stand beside the words in Claude Code, and a word names one that cannot be shown", () => {
    const reader = new ClaudeReader();
    const use = { type: "tool_use", id: "t", name: "Read", input: { file_path: "a.png" } };
    reader.read(message({ type: "assistant", message: { id: "m", content: [use] } }));
    const image = (media_type: string) => ({ type: "image", source: { type: "base64", media_type, data: "AAAA" } });
    const content = [{ type: "text", text: "two" }, image("image/png"), image("image/tiff")];
    const result = { type: "tool_result", tool_use_id: "t", content };
    expect(reader.read(message({ type: "user", message: { role: "user", content: [result] } }))).toMatchObject([
      { id: "t", status: "done", result: "two\n[image]", images: [png] },
    ]);
  });

  it("come from the tools of Codex and from what it has drawn itself", () => {
    const reader = new CodexReader();
    const content = [
      { type: "image", data: "AAAA", mimeType: "image/png" },
      { type: "text", text: "the page" },
      { type: "image", data: "AAAA", mimeType: "image/tiff" },
    ];
    const call = { type: "mcpToolCall", server: "ade-browser", tool: "screenshot", status: "completed" };
    expect(reader.item({ ...call, id: "a", result: { content } })).toMatchObject({
      ...{ result: "the page\n[image]", images: [png] },
    });
    const drawn = { id: "b", type: "imageGeneration", status: "completed", revisedPrompt: "a cat", result: "AAAA" };
    expect(reader.item(drawn)).toMatchObject({ name: "CodexPicture", input: { description: "a cat" }, images: [png] });
    expect(reader.item({ ...drawn, id: "c", result: "" })).not.toHaveProperty("images");
  });

  it("come from agents of the protocol, which may end an action without its name", () => {
    const reader = new AcpReader();
    const call = {
      sessionUpdate: "tool_call",
      toolCallId: "1",
      title: "ade-chat_show_page",
      rawInput: { html: "<p>" },
    };
    reader.read(call);
    const content = [{ type: "content", content: { type: "image", data: "AAAA", mimeType: "image/png" } }];
    const [item] = reader.read({
      ...{ sessionUpdate: "tool_call_update", toolCallId: "1", status: "completed", title: "", content },
    });
    expect(item).toMatchObject({ name: "ade-chat_show_page", status: "done", images: [png] });
    expect(item).not.toHaveProperty("result");
    expect(shownBy(item)).toBe("page");
    // In the text of an answer there is no place for one, so a word stands for it.
    const block = { type: "image", data: "AAAA", mimeType: "image/png" };
    expect(reader.read({ sessionUpdate: "agent_message_chunk", content: block } as never)).toMatchObject([
      { type: "text", text: "[image]" },
    ]);
  });

  it("do not go to the window with the item, which only says how many there are", () => {
    expect(forWindow(tool("Read", {}, { images: [png, png], result: "x" }))).toEqual(
      tool("Read", {}, { result: "x", pictures: 2 }),
    );
    const text: ChatItem = { id: "a", type: "text", text: "a" };
    expect(forWindow(text)).toBe(text);
  });

  it("of a saved conversation can be asked for while it is looked into", async () => {
    const looks = new Looks();
    const items = [tool("Read", {}, { images: [png] })];
    expect((await looks.into("1", async () => ({ items }))).items[0]).not.toHaveProperty("images");
    expect(looks.itemsOf("1")[0]).toBe(items[0]);
    expect(looks.itemsOf("2")).toEqual([]);
  });
});

describe("the pictures an item names", () => {
  const said = (text: string, more = {}): ChatItem => ({ id: "a", type: "text", text, ...more });

  it("are the files in the text of an answer that is complete", () => {
    const text = [
      "![A chart](out/chart.png) and ![](<my chart.svg>) ![again](out/chart.png 'title')",
      "![far](https://x.test/a.png) [a link](b.png) ![full](file:///C:/a%20b.png)",
    ].join("\n");
    expect(namedPictures(said(text))).toEqual(["out/chart.png", "my chart.svg", "C:/a b.png"]);
    expect(namedPictures(said(text, { streaming: true }))).toEqual([]);
    const odd = "![x](out/chart(1).png) ![a [b] c](c.png) (![in a remark](d.png)) ![open [d](e.png)";
    expect(namedPictures(said(odd))).toEqual(["out/chart(1).png", "c.png", "d.png"]);
  });

  it("are the one an agent has looked at, unless it gives the picture itself", () => {
    const read = (more = {}, file_path = "/p/A.PNG") => tool("Read", { file_path }, more);
    expect(namedPictures(read())).toEqual(["/p/A.PNG"]);
    for (const other of [read({ pictures: 1 }), read({ images: [png] }), read({ status: "error" }), read({}, "a.ts")])
      expect(namedPictures(other)).toEqual([]);
  });
});

it("knows the tools that show something by the names of every agent, and only them", () => {
  const names = ["mcp__ade-chat__show_picture", "ade-chat_show_picture", "ade-chat: show_picture"];
  for (const name of names) expect(shownBy(tool(name))).toBe("picture");
  for (const name of ["mcp__other__show_picture", "show_page", "mcp__ade-chat__show_pages", "my-ade-chatter_show_page"])
    expect(shownBy(tool(name))).toBeUndefined();
  expect(shownBy(tool(names[0], {}, { status: "error" }))).toBeUndefined();
  const result = shownNote("0123456789abcdef");
  expect(shownCopy(tool(names[0], {}, { result }))).toBe("0123456789abcdef");
  expect(shownCopy(tool("Bash", {}, { result }))).toBeUndefined();
});

describe("the copies", () => {
  let folder: string;
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "ade-unit-"));
  });
  afterEach(() => rmSync(folder, { recursive: true, force: true }));
  const pictures = () =>
    readdirSync(folder, { recursive: true, withFileTypes: true }).filter(
      (one) => one.isFile() && !one.name.endsWith(".json"),
    );

  it("stay as they were first, and go with the conversation", async () => {
    const copies = new Copies(folder);
    await copies.keep("../s/1", "a", urlOf("one", "image/svg+xml"));
    await copies.keep("../s/1", "a", urlOf("two"));
    await copies.keep("s2", "a", urlOf("other"));
    expect(await copies.find(["../s/1"], "a")).toBe(urlOf("one", "image/svg+xml"));
    expect(await copies.find(["../s/1"], "x")).toBeNull();
    expect(await copies.find(["none", "s2"], "a")).toBe(urlOf("other"));
    await copies.forget("../s/1");
    expect(await copies.find(["../s/1"], "a")).toBeNull();
    expect(await copies.find(["s2"], "a")).toBe(urlOf("other"));
  });

  it("with the same words are told apart by their order, through all parts of a chat", async () => {
    const copies = new Copies(folder);
    await copies.keepLast("old", "1", "same", urlOf("one"));
    await copies.keepLast("old", "2", "same", null);
    await copies.keepLast("new", "3", "same", urlOf("three"));
    // Told once more, it is still the same one.
    await copies.keepLast("new", "3", "same", urlOf("four"));
    const all = [0, 1, 2, 3].map((fromEnd) => copies.findTurn(["new", "old"], { words: "same", fromEnd }));
    expect(await Promise.all(all)).toEqual([urlOf("three"), null, urlOf("one"), null]);
    expect(await copies.findTurn(["new"], { words: "other", fromEnd: 0 })).toBeNull();
  });

  it("of which a note is broken are missing, and can be kept anew", async () => {
    const copies = new Copies(folder);
    await copies.keep("s", "a", urlOf("one"));
    await copies.keepLast("s", "1", "same", urlOf("two"));
    const notes = readdirSync(folder, { recursive: true, withFileTypes: true }).filter(({ name }) =>
      name.endsWith(".json"),
    );
    for (const note of notes) writeFileSync(join(note.parentPath, note.name), "[{");
    expect(await copies.find(["s"], "a")).toBeNull();
    expect(await copies.findTurn(["s"], { words: "same", fromEnd: 0 })).toBeNull();
    await copies.keep("s", "a", urlOf("three"));
    await copies.keepLast("s", "2", "same", urlOf("four"));
    expect(await copies.find(["s"], "a")).toBe(urlOf("three"));
    expect(await copies.findTurn(["s"], { words: "same", fromEnd: 0 })).toBe(urlOf("four"));
    expect(pictures().filter(({ name }) => name.endsWith(".new"))).toEqual([]);
  });

  it("are not made of what is too large or no picture", async () => {
    const copies = new Copies(folder);
    await copies.keep("s", "a", urlOf("x".repeat(LARGEST_COPY + 1)));
    await copies.keep("s", "a", "https://x.test/a.png");
    expect(readdirSync(folder)).toEqual([]);
  });

  it("make room by the oldest ones, and go on after a failure", async () => {
    const copies = new Copies(folder, 1000);
    const big = (letter: string) => urlOf(letter.repeat(400));
    for (const [index, name] of ["a", "b"].entries()) {
      await copies.keep(name, name, big(name));
      for (const one of pictures()) {
        const path = join(one.parentPath, one.name);
        if (statSync(path).mtimeMs > 1e12) utimesSync(path, 1000 + index, 1000 + index);
      }
    }
    await copies.keep("c", "c", big("c"));
    expect(await copies.find(["a"], "a")).toBeNull();
    expect(await copies.find(["b"], "b")).toBe(big("b"));
    expect(await copies.find(["c"], "c")).toBe(big("c"));
    // What had to go can be kept anew.
    await copies.keep("a", "a", urlOf("again"));
    expect(await copies.find(["a"], "a")).toBe(urlOf("again"));
  });
});

describe("the tools that show something", () => {
  const show = {
    picture: async (path: string) => {
      if (path === "gone.png") throw new Error("no such file");
      return `shown ${path}`;
    },
    page: vi.fn(() => "seen"),
  };
  async function call(name: string, input: object) {
    const [mine, its] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "1" });
    await Promise.all([createShowServer(show).connect(its), client.connect(mine)]);
    const answer = await client.callTool({ name, arguments: { ...input } });
    const about = client.getInstructions();
    await client.close();
    return { text: (answer.content as { text: string }[])[0].text, failed: answer.isError === true, about };
  }

  it("answer in a few words, and say why a picture cannot be shown", async () => {
    expect(await call("show_picture", { path: "a.png", caption: "A" })).toMatchObject({ text: "shown a.png" });
    expect(await call("show_picture", { path: "gone.png" })).toMatchObject({ text: "no such file", failed: true });
    const page = await call("show_page", { html: "<p>1</p>", title: "One", height: 300 });
    expect(page).toMatchObject({ text: "seen", failed: false });
    expect(page.about).toContain("show_page");
    show.page.mockImplementationOnce(() => {
      throw new Error("turned off");
    });
    expect(await call("show_page", { html: "<p>1</p>" })).toMatchObject({ text: "turned off", failed: true });
  });

  it("refuse a page that is too high", async () => {
    expect((await call("show_page", { html: "x", height: 5000 })).failed).toBe(true);
  });
});
