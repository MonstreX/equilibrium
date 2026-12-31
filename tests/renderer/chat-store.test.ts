import { beforeEach, describe, expect, it, vi } from "vitest";

/** What the window does when the core tells something. */
const { heard, invoke, kept } = vi.hoisted(() => {
  const kept = new Map<string, string>();
  const heard: Record<string, (payload: unknown) => void> = {};
  const invoke = vi.fn(async (..._args: unknown[]) => ({ ok: true }));
  const on = (event: string, listener: (payload: unknown) => void) => {
    heard[event] = listener;
  };
  vi.stubGlobal("document", { addEventListener: () => undefined });
  vi.stubGlobal("window", {
    ade: { invoke, on },
    localStorage: {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, text: string) => kept.set(key, text),
      removeItem: (key: string) => kept.delete(key),
    },
    addEventListener: () => undefined,
    matchMedia: () => ({ matches: true }),
    ...{ setTimeout: () => 1, clearTimeout: () => undefined },
  });
  return { heard, invoke, kept };
});

/** What is kept on this computer for the next window. */
const keptIn = (place: string) => JSON.parse(kept.get(place) ?? "null")?.content;
const keepIn = (place: string, content: unknown) => kept.set(place, JSON.stringify({ server: "a", content }));

import {
  connectChats,
  isUnused,
  loadChat,
  saveDrafts,
  sendToAgent,
  setDraft,
  showEarlier,
  useChats,
} from "../../src/renderer/chat/store";
import { useView } from "../../src/renderer/state";

beforeEach(() => {
  useChats.setState({ chats: { chat: { info: {}, items: [] } } as never, drafts: {} });
});

it("gives a chat away only while nothing has been said or prepared in it", () => {
  expect(isUnused("chat")).toBe(true);
  setDraft("chat", { text: "not sent yet" });
  expect(isUnused("chat")).toBe(false);
  setDraft("chat", { text: "" });
  expect(isUnused("chat")).toBe(true);
  setDraft("chat", { images: [{ mediaType: "image/png", base64: "" }] });
  expect(isUnused("chat")).toBe(false);
  setDraft("chat", { images: [] });
  useChats.setState({ chats: { chat: { info: {}, items: [{ id: "1", type: "user", text: "said" }] } } as never });
  expect(isUnused("chat")).toBe(false);
  expect(isUnused("not loaded")).toBe(false);
});

it("does not believe an event that is older than the messages it has got", () => {
  connectChats();
  const chat = () => useChats.getState().chats.chat;
  const item = (id: string) => ({ id, type: "text", text: id }) as const;
  heard.chatReset({ tabId: "chat", items: [item("b")], hasEarlier: true });
  expect(chat().info.hasEarlier).toBe(true);
  showEarlier("chat", { items: [item("a")], hasEarlier: false });
  // It was on its way when the older messages came.
  heard.chatInfo({ tabId: "chat", status: "idle", hasEarlier: true });
  expect(chat().info).toMatchObject({ status: "idle", hasEarlier: false });
  expect(chat().items.map(({ id }) => id)).toEqual(["a", "b"]);
});

it("keeps what was typed and the pictures while the server of the chat is out of reach", () => {
  connectChats();
  const state = (tabs: object[], away: string[] = []) => ({ projects: [{ id: "p", env: "ssh:a" }], tabs, away });
  const tab = { id: "chat", kind: "chat", projectId: "p" };
  const images = [{ mediaType: "image/png" as const, base64: "" }];
  heard.state(state([tab]));
  setDraft("chat", { text: "typed", images });
  heard.state(state([], ["a"]));
  expect(useChats.getState().drafts.chat).toEqual({ text: "typed", images });
  // Its messages are read anew.
  expect(useChats.getState().chats).toEqual({});
  invoke.mockClear();
  saveDrafts();
  expect(invoke).not.toHaveBeenCalled();
  heard.state(state([tab]));
  expect(invoke.mock.calls).toEqual([["chatDraft", "chat", "typed"]]);
  heard.state(state([]));
  expect(useChats.getState().drafts).toEqual({});
});

it("keeps a text on this computer that the server could not get before the window was closed", async () => {
  const state = (parted: string[]) => ({
    projects: [{ id: "p", env: "ssh:a" }],
    tabs: [{ id: "typed", kind: "chat", projectId: "p" }],
    ...{ away: [], parted },
  });
  heard.state(state(["a"]));
  setDraft("typed", { text: "in the tunnel" });
  saveDrafts();
  expect([...kept.keys()]).toEqual(["unsent:chat:typed"]);
  expect(keptIn("unsent:chat:typed").text).toBe("in the tunnel");
  heard.state(state([]));
  await Promise.resolve();
  expect(invoke).toHaveBeenLastCalledWith("chatDraft", "typed", "in the tunnel");
  expect(kept.size).toBe(0);
  // Left by an earlier window.
  keepIn("unsent:chat:other", { text: "from yesterday", known: [""] });
  heard.state({ ...state([]), tabs: [{ id: "other", kind: "chat", projectId: "p" }] });
  expect(useChats.getState().drafts.other?.text).toBe("from yesterday");
});

it("keeps a text that did not get through before the window is told of the cut", async () => {
  const app = {
    ...{ projects: [{ id: "p", env: "ssh:a" }], away: [], parted: [] },
    tabs: [{ id: "frozen", kind: "chat", projectId: "p" }],
  };
  useView.setState({ app: app as never });
  heard.state(app);
  setDraft("frozen", { text: "typed on a frozen line" });
  invoke.mockRejectedValueOnce(new Error("A is not connected."));
  saveDrafts();
  await vi.waitFor(() => expect(keptIn("unsent:chat:frozen")?.text).toBe("typed on a frozen line"));
  heard.state({ ...app, parted: ["a"] });
  heard.state(app);
  await vi.waitFor(() => expect(kept.has("unsent:chat:frozen")).toBe(false));
});

describe("a message that the server has given back during a cut", () => {
  const state = (draft: string | undefined, parted: string[] = []) => ({
    ...{ projects: [{ id: "p", env: "ssh:a" }], away: [], parted },
    tabs: [{ id: "back", kind: "chat", projectId: "p", draft }],
  });
  const text = () => useChats.getState().drafts.back?.text;
  const send = async (words: string) => {
    setDraft("back", { text: words });
    saveDrafts();
    await Promise.resolve();
  };
  beforeEach(() => {
    heard.state({ ...state(undefined), tabs: [] });
    useView.setState({ app: state(undefined) as never });
    heard.state(state(undefined));
  });

  it("stands in the field in front of what was typed since", async () => {
    await send("");
    heard.state(state(undefined, ["a"]));
    setDraft("back", { text: "typed since" });
    heard.state(state("important"));
    expect(text()).toBe("important\n\ntyped since");
    // Told once more, after the user has thrown it away.
    setDraft("back", { text: "typed since" });
    heard.state(state("important"));
    expect(text()).toBe("typed since");
  });

  it("is not taken for the text that was there before", async () => {
    await send("half");
    setDraft("back", { text: "half a word" });
    heard.state(state("half", ["a"]));
    heard.state(state("half"));
    expect(text()).toBe("half a word");
    heard.state(state("important\n\nhalf"));
    expect(text()).toBe("important\n\nhalf a word");
  });

  it("is not taken for the beginning of a text with the same letters", async () => {
    await send("");
    heard.state(state(undefined, ["a"]));
    setDraft("back", { text: "go on with the tests" });
    heard.state(state("go"));
    expect(text()).toBe("go\n\ngo on with the tests");
  });

  it("does not bring a message twice whose call was cut off", async () => {
    await send("");
    invoke.mockRejectedValueOnce(new Error("A is not connected."));
    await expect(sendToAgent("back", { text: "second", images: [] })).rejects.toThrow();
    heard.state(state(undefined, ["a"]));
    setDraft("back", { text: "second\n\nand more" });
    heard.state(state("first\n\nsecond"));
    expect(text()).toBe("first\n\nsecond\n\nand more");
  });

  it("stands there once if the window was told of it, too", async () => {
    await send("typed");
    heard.chatReturned({ tabId: "back", text: "important", images: [] });
    heard.state(state("important\n\ntyped"));
    expect(text()).toBe("important\n\ntyped");
  });
});

describe("a message that the server has given back before the next window came", () => {
  const next = async (saved: string, draft: string | undefined, known = ["", "half"]) => {
    const app = { projects: [{ id: "p", env: "ssh:a" }], away: [], parted: [] };
    keepIn("unsent:chat:next", { text: saved, known });
    heard.state({ ...app, tabs: [], away: ["a"] });
    heard.state({ ...app, tabs: [{ id: "next", kind: "chat", projectId: "p", draft }] });
    const text = useChats.getState().drafts.next?.text;
    invoke.mockClear();
    saveDrafts();
    expect(invoke.mock.calls).toEqual([["chatDraft", "next", text]]);
    await Promise.resolve();
    expect(kept.has("unsent:chat:next")).toBe(false);
    heard.state({ ...app, tabs: [] });
    return text;
  };

  // Every window looks for them once in a tab, and this file has only one window.
  it("stands in front of what the last window has kept", async () => {
    expect(await next("typed in the tunnel", "important\n\nhalf")).toBe("important\n\ntyped in the tunnel");
  });
});

const message = (id: string, text: string) => ({ id, type: "user", text });

describe("a message whose call was cut off", () => {
  const images = [{ mediaType: "image/png" as const, base64: "" }];
  beforeEach(async () => {
    const app = { projects: [{ id: "p", env: "ssh:a" }], tabs: [{ id: "chat", kind: "chat", projectId: "p" }] };
    useView.setState({ app: app as never });
    useChats.setState({ chats: { chat: { info: {}, items: [message("1", "again")] } } as never });
    invoke.mockRejectedValueOnce(new Error("A is not connected."));
    await expect(sendToAgent("chat", { text: "again", images })).rejects.toThrow();
    const { text } = useChats.getState().drafts.chat ?? {};
    setDraft("chat", { text: `${text}\n\nand more` });
  });
  const draft = () => useChats.getState().drafts.chat;
  const open = async (items: object[]) => {
    invoke.mockResolvedValueOnce({ info: {}, items } as never);
    loadChat("chat");
    await vi.waitFor(() => expect(useChats.getState().chats.chat?.items).toEqual(items));
  };

  it("goes from the field if it has arrived after all", async () => {
    expect(draft()).toEqual({ text: "again\n\nand more", images });
    await open([message("1", "again"), message("2", "again")]);
    expect(draft()).toEqual({ text: "and more", images: [] });
    // Only once: the same text may be typed again.
    setDraft("chat", { text: "again" });
    await open([message("1", "again"), message("2", "again"), message("3", "again")]);
    expect(draft()?.text).toBe("again");
  });

  it("goes from the field of the next window, too", async () => {
    // The doubt is asked for once, and here nothing but the kept one is left.
    expect(keptIn("doubt:chat")).toEqual({ text: "again", images: 0, before: 1 });
    await open([message("1", "again"), message("2", "again")]);
    expect(kept.has("doubt:chat")).toBe(false);
    keepIn("doubt:chat", { text: "again", images: 0, before: 1 });
    setDraft("chat", { text: "again", images });
    await open([message("1", "again"), message("2", "again"), message("3", "ok")]);
    expect(draft()).toEqual({ text: "", images });
  });

  it("stays in the field if it has not", async () => {
    await open([message("1", "again"), message("2", "of another window")]);
    expect(draft()).toEqual({ text: "again\n\nand more", images });
  });
});

it("keeps older messages in front of a chat that is read anew", async () => {
  const chat = (items: object[], hasEarlier: boolean) => ({ info: { hasEarlier }, items });
  const [a, b, c] = ["a", "b", "c"].map((id) => message(id, id));
  useChats.setState({ chats: { chat: chat([a, b], false) } as never });
  invoke.mockResolvedValueOnce(chat([b, c], true) as never);
  loadChat("chat");
  await vi.waitFor(() => expect(useChats.getState().chats.chat).toEqual(chat([a, b, c], false)));
  // After another conversation has begun there is nothing in common.
  invoke.mockResolvedValueOnce(chat([message("z", "z")], true) as never);
  loadChat("chat");
  await vi.waitFor(() => expect(useChats.getState().chats.chat?.items.map(({ id }) => id)).toEqual(["z"]));
});
