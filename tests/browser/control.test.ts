import { beforeEach, expect, it, vi } from "vitest";
import { Control } from "../../src/main/browser/control";
import { place } from "./stage";

const here = place();
let control: Control;
const changed = vi.fn();
const waits = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  control = new Control(here.store, { changed, waits });
});

it("asks once about a new site and forgets the answer with the end of the turn", async () => {
  await control.allow("agent", null);
  await control.allow("agent", "known.com");
  expect(changed).not.toHaveBeenCalled();
  const both = Promise.all([control.allow("agent", "new.com"), control.allow("agent", "new.com")]);
  expect(control.requests()[0]).toMatchObject({ projectId: "p", site: "new.com", agent: "Chat" });
  expect(control.isWaiting("agent")).toBe(true);
  control.answer(control.requests()[0].id, "once");
  await both;
  await control.allow("agent", "new.com");
  expect(control.requests()).toEqual([]);
  // The tab waits once, however many questions there are.
  expect(waits.mock.calls).toEqual([
    ["agent", true],
    ["agent", false],
  ]);

  // The answer was for this agent only.
  const foreign = control.allow("other", "new.com");
  expect(control.requests()).toHaveLength(1);
  control.answer(control.requests()[0].id, "deny");
  await expect(foreign).rejects.toThrow("has not allowed");

  control.endTurn("agent");
  const again = control.allow("agent", "new.com");
  expect(control.requests()).toHaveLength(1);
  control.answer(control.requests()[0].id, "always");
  await again;
  expect(here.store.project("p").allowedSites).toEqual(["known.com", "new.com"]);
});

it("does not ask again about a refused site until the next message", async () => {
  const first = control.allow("agent", "new.com");
  control.answer(control.requests()[0].id, "deny");
  await expect(first).rejects.toThrow("has not allowed");
  await expect(control.allow("agent", "new.com")).rejects.toThrow("has not allowed");
  expect(control.requests()).toEqual([]);
  control.endTurn("agent");
  control.allow("agent", "new.com").catch(() => undefined);
  expect(control.requests()).toHaveLength(1);
});

it("refuses everything after the user has taken the control, until the next message", async () => {
  control.begin("agent", "page");
  control.begin("other", "another page");
  expect(control.driven()).toEqual(["page", "another page"]);
  const signal = control.signal("agent");
  const waiting = control.allow("agent", "new.com");
  control.take("page");
  await expect(waiting).rejects.toThrow("has taken control");
  expect(signal.aborted).toBe(true);
  expect(control.requests()).toEqual([]);
  expect(control.driven()).toEqual(["another page"]);
  expect(() => control.begin("agent", "page")).toThrow("has taken control");
  // Its next answer may begin without the user, and a message to another agent changes nothing.
  control.endTurn("agent");
  control.works("agent");
  control.userWrote("other");
  expect(() => control.begin("agent", "page")).toThrow("has taken control");
  expect(control.driven()).toEqual(["another page"]);
  control.userWrote("agent");
  control.begin("agent", "page");
  expect(control.driven()).toEqual(["another page", "page"]);
});

it("ends the use by an agent that acts between its answers, once nothing follows", () => {
  vi.useFakeTimers();
  try {
    control.works("agent");
    control.begin("agent", "page");
    control.acts("agent", false);
    vi.advanceTimersByTime(600_000);
    // The answer goes on, however long the agent thinks.
    expect(control.driven()).toEqual(["page"]);
    control.endTurn("agent");
    control.acts("agent", true);
    control.begin("agent", "page");
    vi.advanceTimersByTime(600_000);
    expect(control.driven()).toEqual(["page"]);
    control.acts("agent", false);
    vi.advanceTimersByTime(30_000);
    control.acts("agent", true);
    control.acts("agent", false);
    vi.advanceTimersByTime(59_000);
    expect(control.driven()).toEqual(["page"]);
    vi.advanceTimersByTime(2000);
    expect(control.driven()).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

it("does not leave a question behind when the answer of the agent ends", async () => {
  const waiting = control.allow("agent", "new.com");
  const [{ id }] = control.requests();
  control.endTurn("agent");
  await expect(waiting).rejects.toThrow();
  expect(control.requests()).toEqual([]);
  expect(waits).toHaveBeenLastCalledWith("agent", false);
  control.answer(id, "always");
  expect(here.store.project("p").allowedSites).toEqual(["known.com"]);
});
