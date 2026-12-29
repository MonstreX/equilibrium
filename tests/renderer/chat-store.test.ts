import { beforeEach, expect, it, vi } from "vitest";

/** What the window does when the core tells something. */
const heard = vi.hoisted(() => {
  const heard: Record<string, (payload: unknown) => void> = {};
  const invoke = vi.fn(async () => ({ ok: true }));
  const on = (event: string, listener: (payload: unknown) => void) => {
    heard[event] = listener;
  };
  vi.stubGlobal("document", { addEventListener: () => undefined });
  vi.stubGlobal("window", {
    ade: { invoke, on },
    addEventListener: () => undefined,
    matchMedia: () => ({ matches: true }),
    ...{ setTimeout: () => 1, clearTimeout: () => undefined },
  });
  return heard;
});

import { connectChats, isUnused, setDraft, showEarlier, useChats } from "../../src/renderer/chat/store";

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
