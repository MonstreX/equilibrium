import { describe, expect, it, vi } from "vitest";
import { claudeReport } from "../../src/main/agents/claude/report";
import { codexReport } from "../../src/main/agents/codex/report";
import { askParts, tellLimits } from "../../src/main/chat/report";

const RESET = "2099-01-01T10:00:00Z";
const AT = Date.parse(RESET);
const window = (utilization: number | null, more = {}) => ({ utilization, resets_at: RESET, ...more });

describe("the report of Claude Code", () => {
  it("has the limits of the plan and of single models", () => {
    const rate_limits = {
      five_hour: window(40, { utilization_precise: 40.6 }),
      seven_day: { utilization: 0, resets_at: null },
      // The same limits in the older form.
      seven_day_opus: window(9),
      model_scoped: [{ display_name: "Fable", utilization: 7, resets_at: RESET }],
      extra_usage: { is_enabled: true, monthly_limit: 50, used_credits: 5, utilization: 10 },
    };
    const { limits, plan } = claudeReport({ usage: { rate_limits, subscription_type: "max" } });
    expect(plan).toBe("max");
    expect(limits).toEqual([
      { kind: "fiveHours", usedPercent: 40.6, resetsAt: AT },
      { kind: "week", usedPercent: 0, resetsAt: null },
      { kind: "week", model: "Fable", usedPercent: 7, resetsAt: AT },
      { kind: "extra", usedPercent: 10, resetsAt: null },
    ]);
  });

  it("leaves out what is not known or not in use", () => {
    const rate_limits = {
      five_hour: null,
      seven_day: window(null),
      seven_day_sonnet: window(3),
      extra_usage: { is_enabled: false, monthly_limit: null, used_credits: null, utilization: 10 },
    };
    expect(claudeReport({ usage: { rate_limits } }).limits).toEqual([
      { kind: "week", model: "Sonnet", usedPercent: 3, resetsAt: AT },
    ]);
  });

  it("does without the parts that failed", () => {
    const servers = [{ name: "notes", status: "failed" as const, error: "secret of the server" }];
    const account = { email: "me@test.example", subscriptionType: "pro" };
    expect(claudeReport({ account, servers })).toMatchObject({
      ...{ email: "me@test.example", plan: "pro", limits: [], models: [] },
      servers: [{ name: "notes", status: "failed" }],
    });
    // An older Claude Code answers with something else.
    expect(claudeReport({ usage: {}, servers: {} as never })).toMatchObject({ limits: [], models: [], servers: [] });
  });
});

describe("the report of Codex", () => {
  const snapshot = (limitId: string, limitName: string | null, usedPercent: number) => ({
    ...{ limitId, limitName, planType: "plus" },
    primary: { usedPercent, windowDurationMins: 300, resetsAt: AT / 1000 },
    secondary: { usedPercent: usedPercent + 1, windowDurationMins: 10_080, resetsAt: null },
  });

  it("has the common limits first and names those of single models", () => {
    const rateLimitsByLimitId = { spark: snapshot("spark", "Codex Spark", 50), codex: snapshot("codex", null, 10) };
    const { limits, plan } = codexReport({ limits: { rateLimits: null, rateLimitsByLimitId } }, undefined);
    expect(plan).toBe("plus");
    expect(limits).toEqual([
      { kind: "fiveHours", usedPercent: 10, resetsAt: AT, minutes: 300 },
      { kind: "week", usedPercent: 11, resetsAt: null, minutes: 10_080 },
      { kind: "fiveHours", model: "Codex Spark", usedPercent: 50, resetsAt: AT, minutes: 300 },
      { kind: "week", model: "Codex Spark", usedPercent: 51, resetsAt: null, minutes: 10_080 },
    ]);
  });

  it("counts what was read from the cache apart from the input", () => {
    const tokens = { inputTokens: 1000, cachedInputTokens: 800, outputTokens: 50 };
    const report = codexReport({ account: { account: null } }, tokens);
    expect(report.models).toEqual([{ input: 200, output: 50, cacheRead: 800 }]);
    expect(report.limits).toEqual([]);
    const [use] = codexReport({}, { ...tokens, cacheWriteInputTokens: 150 }).models;
    expect(use).toEqual({ input: 50, output: 50, cacheRead: 800, cacheWrite: 150 });
  });

  it("tells the state of the servers in the words of the panel", () => {
    const state = (more: object) => codexReport({ servers: { data: [{ name: "a", ...more }] } }, undefined).servers[0];
    expect(state({ runtimeStatus: "connected" })).toEqual({ name: "a", status: "connected" });
    expect(state({ runtimeStatus: "authenticationRequired" }).status).toBe("needs-auth");
    expect(state({ runtimeStatus: "cancelled" }).status).toBe("failed");
    expect(state({ runtimeStatus: null, authStatus: "notLoggedIn" }).status).toBe("needs-auth");
    expect(state({ runtimeStatus: null, toolsError: "no" }).status).toBe("failed");
    expect(state({ runtimeStatus: "of tomorrow" }).status).toBe("unknown");
  });
});

it("tells the app the common limits only, and nothing if there are none", () => {
  const limits = vi.fn();
  const [fiveHour, model] = [{ usedPercent: 1, resetsAt: AT }, "Fable"];
  tellLimits({ limits }, { limits: [{ kind: "week", model, ...fiveHour }] });
  expect(limits).not.toHaveBeenCalled();
  const both = [
    { kind: "fiveHours" as const, ...fiveHour },
    { kind: "week" as const, model, usedPercent: 9, resetsAt: AT },
  ];
  tellLimits({ limits }, { limits: both });
  expect(limits).toHaveBeenCalledExactlyOnceWith({ fiveHour, weekly: undefined });
  // One of another length is known by it.
  const month = { usedPercent: 60, resetsAt: AT, minutes: 43_200 };
  tellLimits({ limits }, { limits: [{ kind: "week", ...month }] });
  expect(limits).toHaveBeenLastCalledWith({ fiveHour: undefined, weekly: month });
});

it("keeps the parts that were told and the reasons of the others", async () => {
  const fail = async () => {
    throw new Error("no network");
  };
  const asked = await askParts({ one: async () => 1, two: fail, three: fail });
  expect(asked).toEqual({ told: { one: 1 }, problems: ["no network"] });
});
