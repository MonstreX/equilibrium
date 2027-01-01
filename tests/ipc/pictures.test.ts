import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Copies } from "../../src/main/chat/copies";
import { PictureDesk } from "../../src/main/ipc/pictures";
import { loadPicture } from "../../src/main/ipc/web-picture";
import { shownCopy } from "../../src/shared/pictures";
import { setLanguage } from "../../src/shared/texts";
import type { ChatItem, ChatTab } from "../../src/shared/types";
import { place } from "../browser/stage";

setLanguage("en");

const here = place();
let desk: PictureDesk;
const lend = vi.fn((_tab: string, name: string, server: () => never) => ({ name, server, codexOptions: [] }));

beforeEach(() => {
  lend.mockClear();
  desk = new PictureDesk(here.store, new Copies(join(here.root, "data", "pictures")), { lend } as never);
});

const draw = (name: string, data: string) => writeFileSync(join(here.root, name), data);
const urlOf = (data: string) => `data:image/png;base64,${Buffer.from(data).toString("base64")}`;
const tab = () => here.store.tab("agent") as ChatTab;
const answer = (id: string, text = "See ![it](chart.png)"): ChatItem => ({ id, type: "text", text });
const seen = (item: ChatItem, path = "chart.png", items = [item]) =>
  desk.picture(desk.placeOf(tab()), items, { item: item.id, path });

describe("a picture an answer names", () => {
  it("stays as it was when the answer was given", async () => {
    draw("chart.png", "one");
    await desk.said("agent", answer("a"));
    draw("chart.png", "two");
    expect(await seen(answer("a"))).toBe(urlOf("one"));
    // The same words again, with the new picture.
    await desk.said("agent", answer("b"));
    expect(await seen(answer("b"))).toBe(urlOf("two"));
    expect(await seen(answer("a"))).toBe(urlOf("one"));
  });

  it("is told from others with the same words also when the agent has given other numbers after a restart", async () => {
    for (const [id, data] of [
      ["a", "one"],
      ["b", "two"],
      ["c", "three"],
    ]) {
      draw("chart.png", data);
      await desk.said("agent", answer(id));
    }
    draw("chart.png", "four");
    const again = ["x", "y", "z"].map((id) => answer(id));
    const other = answer("o", "Not ![it](chart.png)");
    const all = [again[0], other, again[1], again[2]];
    const look = (items: ChatItem[]) =>
      Promise.all(again.slice(-items.length).map((one) => seen(one, undefined, items)));
    expect(await look(all)).toEqual(["one", "two", "three"].map(urlOf));
    // Of a long conversation only the end is loaded.
    expect(await look(again.slice(1))).toEqual(["two", "three"].map(urlOf));
  });

  it("is the right one also when it is asked for while it is still being kept", async () => {
    draw("chart.png", "one");
    await desk.said("agent", answer("a"));
    draw("chart.png", "two");
    const kept = desk.said("agent", answer("b"));
    expect(await seen(answer("b"), undefined, [answer("a"), answer("b")])).toBe(urlOf("two"));
    await kept;
  });

  it("is kept when it is seen for the first time, also in the part of an agent before", async () => {
    draw("chart.png", "one");
    expect(await seen(answer("a"))).toBe(urlOf("one"));
    draw("chart.png", "two");
    here.store.update(() =>
      Object.assign(tab(), { before: [{ provider: "claude", sessionId: "agent" }], sessionId: "s2" }),
    );
    expect(await seen(answer("a"))).toBe(urlOf("one"));
    await desk.forget("agent");
    expect(await seen(answer("a"))).toBe(urlOf("two"));
  });

  it("is nothing if the file is gone, no picture or a folder", async () => {
    mkdirSync(join(here.root, "folder.png"));
    draw("notes.txt", "x");
    for (const path of ["gone.png", "folder.png", "notes.txt"]) expect(await seen(answer("a"), path)).toBeNull();
    await expect(desk.said("agent", answer("a"))).resolves.toBeUndefined();
  });
});

it("gives back a picture of a result by its place", async () => {
  const images = [{ mediaType: "image/png" as const, base64: "AAAA" }];
  const item: ChatItem = { id: "t", type: "tool", name: "Read", input: {}, status: "done", images };
  const ask = (index: number, of: ChatItem | undefined = item) =>
    desk.picture(desk.placeOf(tab()), of ? [of] : [], { item: "t", index });
  expect(await ask(0)).toBe("data:image/png;base64,AAAA");
  expect(await ask(1)).toBeNull();
  expect(await desk.picture(desk.placeOf(tab()), [], { item: "t", index: 0 })).toBeNull();
});

describe("show_picture", () => {
  /** What the tool of the agent does, as its server calls it. */
  const show = (path: string) =>
    (desk as unknown as { show(tab: string, path: string): Promise<string> }).show("agent", path);
  const shown = (result: string): ChatItem => ({
    ...{
      id: "t",
      type: "tool",
      name: "mcp__ade-chat__show_picture",
      input: { path: "chart.png" },
      status: "done",
      result,
    },
  });

  it("keeps the picture of each call, though path and words are the same", async () => {
    draw("chart.png", "one");
    const first = shown(await show("chart.png"));
    draw("chart.png", "two");
    const second = shown(await show("chart.png"));
    draw("chart.png", "three");
    expect(shownCopy(first)).not.toBe(shownCopy(second));
    expect([await seen(first), await seen(second)]).toEqual([urlOf("one"), urlOf("two")]);
  });

  it("says why it cannot be shown", async () => {
    draw("notes.txt", "x");
    await expect(show("notes.txt")).rejects.toThrow("no picture the chat can show");
    await expect(show("gone.png")).rejects.toThrow();
    here.store.update((state) => (state.settings.agentShows = false));
    await expect(show("notes.txt")).rejects.toThrow("turned this off");
    expect(() => (desk as unknown as { page(): string }).page()).toThrow("turned this off");
  });

  it("is offered only as long as the user wants it", () => {
    expect(desk.accessFor("agent")).toMatchObject({ name: "ade-chat" });
    here.store.update((state) => (state.settings.agentShows = false));
    expect(desk.accessFor("agent")).toBeUndefined();
    expect(lend).toHaveBeenCalledTimes(1);
  });
});

describe("a picture of the web", () => {
  const load = (answer: Response | Error) => {
    const fetch = vi.fn(async () => {
      if (answer instanceof Error) throw answer;
      return answer;
    });
    return { fetch, picture: loadPicture("https://x.test/a.png", fetch) };
  };
  const image = (body: string, status = 200, type = "image/PNG; charset=x") =>
    new Response(body, { status, headers: { "content-type": type } });

  it("is loaded without the logins of the user", async () => {
    const { fetch, picture } = load(image("one"));
    expect(await picture).toBe(urlOf("one"));
    expect(fetch).toHaveBeenCalledWith("https://x.test/a.png", expect.objectContaining({ credentials: "omit" }));
  });

  it("is refused if it is something else, or nothing comes", async () => {
    for (const answer of [image("x", 404), image("x", 200, "text/html"), new Error("no network")])
      await expect(load(answer).picture).rejects.toThrow("could not be loaded");
    const torn = new ReadableStream({ pull: (stream) => stream.error(new Error("socket hang up")) });
    const answer = new Response(torn, { headers: { "content-type": "image/png" } });
    await expect(load(answer).picture).rejects.toThrow("could not be loaded");
    await expect(load(image("x".repeat(30_000_001))).picture).rejects.toThrow("too large");
  });
});
