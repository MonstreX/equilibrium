import { beforeEach, expect, it, vi } from "vitest";
import { defaultEfforts } from "../../src/main/agents/claude/defaults";

const program = vi.hoisted(() => ({
  starts: [] as { settingSources?: string[] }[],
  model: "",
  closed: 0,
  broken: false,
}));
vi.mock("../../src/main/agents/claude/program", () => ({ claudeCommand: () => "claude" }));
vi.mock("@anthropic-ai/claude-agent-sdk", () => ({
  query: ({ options }: { options: { settingSources?: string[] } }) => {
    program.starts.push(options);
    return {
      initializationResult: async () => {
        if (program.broken) throw new Error("no program");
        return { models: [{ value: "opus" }, { value: "small" }] };
      },
      setModel: async (model: string) => {
        program.model = model;
      },
      getSettings: async () => ({ applied: { effort: program.model === "opus" ? "high" : null } }),
      close: () => program.closed++,
    };
  },
}));

const start = (profile: string) => ({ env: "win" as const, path: "C:\\p", profile });

beforeEach(() => {
  Object.assign(program, { starts: [], closed: 0, broken: false });
});

it("starts no servers of the user", async () => {
  await defaultEfforts(start("servers"));
  expect(program.starts).toEqual([expect.objectContaining({ strictMcpConfig: true })]);
});

it("asks once for a profile, without the settings of the user, and ends the program", async () => {
  const [first, second] = await Promise.all([defaultEfforts(start("a")), defaultEfforts(start("a"))]);
  // A model without levels has none.
  expect([...first]).toEqual([["opus", "high"]]);
  expect(second).toBe(first);
  expect(program.starts).toEqual([expect.objectContaining({ settingSources: [], persistSession: false })]);
  expect(program.closed).toBe(1);
  await defaultEfforts(start("b"));
  expect(program.starts).toHaveLength(2);
});

it("asks again after an hour, as the plan of the account may have changed", async () => {
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  await defaultEfforts(start("d"));
  clock.mockReturnValue(now + 3_599_999);
  await defaultEfforts(start("d"));
  expect(program.starts).toHaveLength(1);
  clock.mockReturnValue(now + 3_600_000);
  await defaultEfforts(start("d"));
  expect(program.starts).toHaveLength(2);
  clock.mockRestore();
});

it("asks again after a failure", async () => {
  program.broken = true;
  await expect(defaultEfforts(start("c"))).rejects.toThrow("no program");
  expect(program.closed).toBe(1);
  program.broken = false;
  expect((await defaultEfforts(start("c"))).get("opus")).toBe("high");
});
