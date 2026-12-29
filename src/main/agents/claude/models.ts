import type { ModelInfo } from "@anthropic-ai/claude-agent-sdk";
import type { ChatModel } from "@shared/types";

/** The entry that follows the choice of Claude Code. */
const DEFAULT = "default";
/** The entry that plans with Opus and works with Sonnet, so neither of them alone is the same. */
const MIXED = "opusplan";

/** `claude-opus-5-6` is "Opus 5.6", also with what the cloud providers put around it; other ids stay as they are. */
export function modelName(id: string): string {
  const [, family, major, minor, long] =
    id.match(/(?:^|[./])claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:[-@]\d{8})?(?:-v\d+(?::\d+)?)?(\[1m\])?$/) ?? [];
  if (!family) return id;
  const version = minor ? `${major}.${minor}` : major;
  return `${family[0].toUpperCase()}${family.slice(1)} ${version}${long ? " (1M)" : ""}`;
}

/** Names with the version. Claude Code itself says only "Opus", "Opus (1M context)" or "Default". */
function nameOf({ value, displayName, resolvedModel }: ModelInfo): string {
  const real = resolvedModel ? modelName(resolvedModel) : "";
  if (value === DEFAULT) return real || displayName;
  return real.startsWith(`${displayName.replace(/ \(.*\)$/, "")} `) ? real : displayName;
}

/** The models to choose from, and the way from any name of a model to its place among them. */
export class ClaudeModels {
  readonly list: ChatModel[];
  private readonly shown: ModelInfo[];

  constructor(
    private readonly models: ModelInfo[] = [],
    private readonly defaults: ReadonlyMap<string, string> = new Map(),
  ) {
    const usual = models.find(({ value }) => value === DEFAULT)?.resolvedModel;
    const isTwice = models.some(
      ({ value, resolvedModel }) => usual && resolvedModel === usual && value !== DEFAULT && value !== MIXED,
    );
    // "Default" is one of the others most of the time; twice the same model would only puzzle.
    this.shown = models.filter(({ value }) => value !== DEFAULT || !isTwice);
    const usualId = this.idOf(DEFAULT);
    this.list = this.shown.map((model) => ({
      id: model.value,
      name: nameOf(model),
      description: model.description,
      efforts: model.supportedEffortLevels,
      isDefault: model.value === usualId,
      defaultEffort: defaults.get(model.value),
    }));
  }

  /** The same models with the effort each of them has without a choice. */
  withDefaults(defaults: ReadonlyMap<string, string>): ClaudeModels {
    return new ClaudeModels(this.models, defaults);
  }

  /** The same models and one that the conversation has gone over to, unless it is there. */
  including(id: string): ClaudeModels {
    if (this.shown.some(({ value }) => value === id)) return this;
    const added = { value: id, displayName: modelName(id), description: "" };
    return new ClaudeModels([...this.models, added], this.defaults);
  }

  /**
   * The entry for a model as Claude Code calls it, or the same name if none is there. Several entries may lead to one
   * model; then it is the one the user has `chosen`.
   */
  idOf(model: string, chosen?: string): string {
    const wireOf = (id: string | undefined) => this.models.find(({ value }) => value === id)?.resolvedModel ?? id;
    const own = this.shown.find(({ value }) => value === chosen);
    if (own && wireOf(chosen) === wireOf(model)) return own.value;
    const entry =
      this.shown.find(({ value }) => value === model) ??
      this.shown.find(({ value, resolvedModel }) => value !== MIXED && resolvedModel === wireOf(model));
    return entry?.value ?? model;
  }
}
