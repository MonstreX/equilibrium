import { expect, it } from "vitest";
import { groupRuns } from "../../src/renderer/chat/groups";
import { workedIn } from "../../src/renderer/chat/worked";
import { setLanguage, t } from "../../src/shared/texts";
import type { ChatItem } from "../../src/shared/types";

const MINUTE = 60_000;
const START = 1_767_000_000_000;
/** Every item with the minute it was said in. */
const own = (id: string, minute: number, more: object = {}): ChatItem =>
  ({ id, type: "user", text: id, at: START + minute * MINUTE, ...more }) as ChatItem;
const text = (id: string, minute: number, more: object = {}): ChatItem =>
  ({ id, type: "text", text: id, at: START + minute * MINUTE, ...more }) as ChatItem;
const action = (id: string, minute: number, more: object = {}): ChatItem =>
  ({
    ...{ id, type: "tool", name: "Bash", input: {}, status: "done", at: START + minute * MINUTE },
    ...more,
  }) as ChatItem;
const stopped: ChatItem = { id: "stopped", type: "notice", level: "info", text: "Stopped." };

function worked(items: ChatItem[], works = false) {
  const { all, since } = workedIn(groupRuns(items, works), works);
  return {
    all: all.map(({ id, last, tookMs, runs }) => [id, last, tookMs / MINUTE, runs]),
    since: since === undefined ? undefined : (since - START) / MINUTE,
  };
}

it("tells how long each answer took, from the message to the last words", () => {
  const first = [own("a", 0), action("a1", 1), text("a2", 2), action("a3", 3), text("a4", 5)];
  const second = [own("b", 10), text("b1", 11)];
  expect(worked([...first, ...second])).toEqual({
    all: [
      ["a", "a4", 5, ["a1", "a3"]],
      ["b", "b1", 1, []],
    ],
    since: undefined,
  });
  // The answer under way has only its beginning.
  expect(worked([...first, ...second], true)).toEqual({ all: [["a", "a4", 5, ["a1", "a3"]]], since: 10 });
  expect(worked([...first, own("c", 12), own("d", 13, { queued: true })], true).since).toBe(12);
});

it("takes the end the app has seen, as the last words may have grown for long", () => {
  expect(worked([own("a", 0), text("a1", 1, { until: START + 4 * MINUTE })]).all).toEqual([["a", "a1", 4, []]]);
});

it("counts on after a message that went into the work", () => {
  const joined = [own("a", 0), action("a1", 1), own("b", 3), action("b1", 4), text("b2", 6)];
  expect(worked(joined).all).toEqual([["a", "b2", 6, ["a1", "b1"]]]);
  expect(worked(joined, true).since).toBe(0);
});

it("begins anew after an end without words: by the user, by a limit, by a cut or as the app has seen it", () => {
  const limit = { id: "limit", type: "limit", resetsAt: null, at: START + 2 * MINUTE } as ChatItem;
  for (const end of [stopped, limit])
    expect(worked([own("a", 0), action("a1", 1), end, own("b", 3), text("b1", 4)]).all).toEqual([
      ["a", "a1", 1, ["a1"]],
      ["b", "b1", 1, []],
    ]);
  const cut = [own("a", 0), action("a1", 1), own("b", 600), text("b1", 601)];
  expect(worked(cut).all.map(([, , minutes]) => minutes)).toEqual([1, 1]);
  const ended = [own("a", 0), action("a1", 1, { until: START + 2 * MINUTE }), own("b", 3), text("b1", 4)];
  expect(worked(ended).all.map(([, , minutes]) => minutes)).toEqual([2, 1]);
});

it("tells nothing where the times or the message are not known", () => {
  expect(worked([text("a1", 1), action("a2", 2)]).all).toEqual([]);
  expect(worked([own("a", 0, { at: undefined }), text("a1", 1)]).all).toEqual([]);
  expect(worked([own("a", 0), text("a1", 1, { at: undefined })]).all).toEqual([]);
  expect(worked([own("a", 0), stopped]).all).toEqual([]);
});

it("says the time in the words of each language", () => {
  setLanguage("en");
  expect([t().chat.lasted(0, 0, 7), t().chat.lasted(0, 1, 27), t().chat.lasted(2, 0, 5)]).toEqual([
    "7s",
    "1m 27s",
    "2h 0m 5s",
  ]);
  setLanguage("ru");
  expect(t().chat.worked(t().chat.lasted(0, 1, 27), "12:04")).toBe("Работал 1 мин 27 с · 12:04");
});
