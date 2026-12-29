import { expect, it } from "vitest";
import { ClaudeModels, modelName } from "../../src/main/agents/claude/models";

const model = (value: string, displayName: string, resolvedModel?: string) => ({
  ...{ value, displayName, resolvedModel, description: "" },
});

it("reads the name with the version", () => {
  expect(modelName("claude-opus-5-6")).toBe("Opus 5.6");
  expect(modelName("claude-opus-5-6[1m]")).toBe("Opus 5.6 (1M)");
  expect(modelName("claude-sonnet-5")).toBe("Sonnet 5");
  expect(modelName("claude-haiku-4-5-20251001")).toBe("Haiku 4.5");
  expect(modelName("claude-opus-4-20250514")).toBe("Opus 4");
  expect(modelName("us.anthropic.claude-opus-5-6")).toBe("Opus 5.6");
  expect(modelName("eu.anthropic.claude-haiku-4-5-20251001-v1:0")).toBe("Haiku 4.5");
  expect(modelName("claude-opus-4@20250514")).toBe("Opus 4");
  expect(modelName("us.vendor.own-1")).toBe("us.vendor.own-1");
});

it("shows the default model as the one it is", () => {
  const models = new ClaudeModels([
    model("default", "Default (recommended)", "claude-opus-5-6"),
    model("opus", "Opus", "claude-opus-5-6"),
    model("opusplan", "Opus Plan Mode", "claude-opus-5-6"),
  ]);
  expect(models.list.map(({ id, name }) => [id, name])).toEqual([
    ["opus", "Opus 5.6"],
    ["opusplan", "Opus Plan Mode"],
  ]);
  expect(["default", "claude-opus-5-6", "opusplan", "other"].map((id) => models.idOf(id))).toEqual([
    "opus",
    "opus",
    "opusplan",
    "other",
  ]);
});

it("keeps the default model with its real name if no other entry is the same", () => {
  const models = new ClaudeModels([
    model("default", "Default (recommended)", "claude-opus-5-6[1m]"),
    model("opus", "Opus", "claude-opus-5-6"),
  ]);
  expect(models.list.map(({ name }) => name)).toEqual(["Opus 5.6 (1M)", "Opus 5.6"]);
  expect(models.idOf("claude-opus-5-6[1m]")).toBe("default");
});

it("knows that another entry is the default model also by a longer name or an id of a provider", () => {
  const long = new ClaudeModels([
    model("default", "Default (recommended)", "claude-opus-4-6[1m]"),
    model("opus[1m]", "Opus (1M context)", "claude-opus-4-6[1m]"),
  ]);
  expect(long.list.map(({ id, name }) => [id, name])).toEqual([["opus[1m]", "Opus 4.6 (1M)"]]);
  const id = "us.anthropic.claude-opus-5-6";
  const provider = new ClaudeModels([model("default", "Default", id), model(id, "Opus", id)]);
  expect(provider.list.map(({ name }) => name)).toEqual(["Opus 5.6"]);
});

it("keeps the entry the user has chosen as long as it comes to the model in force", () => {
  const models = new ClaudeModels([
    model("default", "Default (recommended)", "claude-opus-5-6"),
    model("opusplan", "Opus Plan Mode", "claude-sonnet-5-6"),
    model("opus", "Opus", "claude-opus-5-6"),
    model("sonnet", "Sonnet", "claude-sonnet-5-6"),
    model("haiku", "Haiku", "claude-haiku-5-5"),
  ]);
  expect(models.idOf("claude-opus-5-6")).toBe("opus");
  expect(models.idOf("claude-opus-5-6", "default")).toBe("opus");
  // Claude Code tells Sonnet for this one in every mode, so Opus means that another one was chosen.
  expect(models.idOf("claude-sonnet-5-6", "opusplan")).toBe("opusplan");
  expect(models.idOf("claude-sonnet-5-6")).toBe("sonnet");
  expect(models.idOf("claude-opus-5-6", "opusplan")).toBe("opus");
  expect(models.idOf("claude-haiku-5-5", "opusplan")).toBe("haiku");
  expect(models.idOf("claude-haiku-5-5", "opus")).toBe("haiku");
  expect(models.idOf("claude-opus-5-6", "gone")).toBe("opus");
});

it("marks the default model and the default effort of each", () => {
  const models = new ClaudeModels([
    model("default", "Default (recommended)", "claude-opus-5-6"),
    model("opus", "Opus", "claude-opus-5-6"),
    model("haiku", "Haiku", "claude-haiku-5-5"),
  ]);
  const marks = ({ list }: ClaudeModels) => list.map((one) => [one.id, one.isDefault, one.defaultEffort]);
  expect(marks(models)).toEqual([
    ["opus", true, undefined],
    ["haiku", false, undefined],
  ]);
  const efforts = new Map([
    ["default", "high"],
    ["opus", "high"],
    ["haiku", "medium"],
  ]);
  // A model that is added later takes no marks away.
  expect(marks(models.withDefaults(efforts).including("claude-opus-4-8"))).toEqual([
    ["opus", true, "high"],
    ["haiku", false, "medium"],
    ["claude-opus-4-8", false, undefined],
  ]);
});
