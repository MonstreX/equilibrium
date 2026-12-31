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
  expect([...kept]).toEqual([["unsent:chat:typed", "in the tunnel"]]);
  heard.state(state([]));
  await Promise.resolve();
  expect(invoke).toHaveBeenLastCalledWith("chatDraft", "typed", "in the tunnel");
  expect(kept.size).toBe(0);
  // Left by an earlier window.
  kept.set("unsent:chat:other", "from yesterday");
  heard.state({ ...state([]), tabs: [{ id: "other", kind: "chat", projectId: "p" }] });
  expect(useChats.getState().drafts.other?.text).toBe("from yesterday");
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
