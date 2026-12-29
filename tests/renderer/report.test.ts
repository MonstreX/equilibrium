import { describe, expect, it } from "vitest";
import { metersOf } from "../../src/renderer/chat/report";
import { busyOf, workedOn } from "../../src/renderer/chat/Working";
import type { ChatItem, ChatReport } from "../../src/shared/types";

const NOW = 1_000_000;
const report = (limits: ChatReport["limits"]): ChatReport => ({ limits, models: [], servers: [], problems: [] });

describe("the bars of the panel", () => {
  it("show what the agent tells, with the context at the end", () => {
    const meters = metersOf(
      report([
        { kind: "fiveHours", usedPercent: 40.6, resetsAt: NOW + 1 },
        { kind: "week", model: "Fable", usedPercent: 96, resetsAt: null },
      ]),
      undefined,
      81.2,
      NOW,
    );
    expect(meters.map(({ part, name, percent, level }) => [part, name, percent, level])).toEqual([
      ["five-hours", "Five hours", 41, "normal"],
      ["week", "Week · Fable", 96, "full"],
      ["context", "Context", 81, "high"],
    ]);
    expect(meters[0].resetsAt).toBe(NOW + 1);
  });

  it("show what was known before until then, and start again after a reset", () => {
    const known = { accountId: "a", updatedAt: 0, fiveHour: { usedPercent: 90, resetsAt: NOW - 1 } };
    const meters = metersOf(report([]), known, undefined, NOW);
    expect(meters).toMatchObject([{ name: "Five hours", percent: 0, level: "normal", resetsAt: null }]);
    expect(metersOf(null, undefined, undefined, NOW)).toEqual([]);
  });
});

describe("the sign of work", () => {
  const waits: ChatItem = { id: "1", type: "user", text: "go", queued: true };

  it("stands there while the agent works, and at its start only for a message", () => {
    expect(busyOf("working", [])).toBe("working");
    expect(busyOf("starting", [waits])).toBe("starting");
    expect(busyOf("starting", [{ ...waits, queued: false }])).toBeNull();
  });

  it("belongs to the message until the agent begins to answer it, then to the last thing it does", () => {
    const user = (id: string, queued: boolean): ChatItem => ({ id, type: "user", text: "", queued });
    const answer: ChatItem = { id: "answer", type: "text", text: "" };
    const remark: ChatItem = { id: "remark", type: "notice", level: "info", text: "" };
    const queue = [user("next", true), user("last", true)];
    const taken = [user("old", false), answer, user("now", false)];
    expect(workedOn("working", [...taken, ...queue])).toBe("now");
    expect(workedOn("working", [...taken, remark, ...queue])).toBe("now");
    const run = { id: "run", items: [], tools: [], folds: false };
    expect(workedOn("working", [...taken, answer, run, ...queue])).toBe("run");
    expect(workedOn("working", [...taken, run, answer, remark, ...queue])).toBe("answer");
    expect(workedOn("starting", [...taken, answer, ...queue])).toBe("next");
    expect(workedOn("working", [user("next", true)])).toBe("next");
    // The agent may go on by itself.
    expect(workedOn("working", [answer])).toBe("answer");
    expect(workedOn("working", [])).toBeUndefined();
    expect(workedOn(null, taken)).toBeUndefined();
  });

  it("goes when the agent rests or asks the user", () => {
    for (const status of ["idle", "attention", "closed", "error"] as const) expect(busyOf(status, [waits])).toBeNull();
  });
});
