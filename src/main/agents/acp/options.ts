import type { ChatInfo } from "@shared/types";
import type { ChatOptions } from "../../chat/agent";

interface Choice {
  value: string;
  name: string;
  description?: string | null;
}

/** Something the user can choose in a session, for example the model. */
export interface ConfigOption {
  id: string;
  category?: string | null;
  type: string;
  currentValue: unknown;
  options?: (Choice | { group: string; name: string; options: Choice[] })[];
}

/** The older way of the protocol to tell the modes. */
export interface SessionModes {
  currentModeId: string;
  availableModes: { id: string; name: string }[];
}

/** The same for the models. */
export interface SessionModels {
  currentModelId: string;
  availableModels: { modelId: string; name: string; description?: string | null }[];
}

export interface Told {
  configOptions?: ConfigOption[] | null;
  modes?: SessionModes | null;
  models?: SessionModels | null;
}

type Part = keyof ChatOptions;
interface Older {
  current: string;
  choices: Choice[];
  /** The request that sets it. */
  request(value: string): Change;
}
interface Change {
  method: string;
  params: Record<string, string>;
}
const CATEGORIES: Record<Part, string> = { model: "model", effort: "thought_level", permissionMode: "mode" };

/** The model, the effort and the mode of a session, as far as the agent offers them. */
export class AcpOptions {
  private options: ConfigOption[] = [];
  private readonly older: Partial<Record<Part, Older>> = {};

  tell({ configOptions, modes, models }: Told): void {
    if (configOptions) this.options = configOptions;
    if (modes)
      this.older.permissionMode = {
        current: modes.currentModeId,
        choices: modes.availableModes.map(({ id, name }) => ({ value: id, name })),
        request: (modeId) => ({ method: "session/set_mode", params: { modeId } }),
      };
    if (models)
      this.older.model = {
        current: models.currentModelId,
        choices: models.availableModels.map(({ modelId, ...one }) => ({ ...one, value: modelId })),
        request: (modelId) => ({ method: "session/set_model", params: { modelId } }),
      };
  }

  /** What is told in the older way is not told again after a change. */
  isNow(part: Part, value: string): void {
    const older = this.older[part];
    if (older) older.current = value;
  }

  /** The request that sets it, or nothing if the agent has no such choice now. */
  change(part: Part, value: string): Change | undefined {
    if (!this.choices(part).some((choice) => choice.value === value)) return undefined;
    const option = this.find(part);
    if (!option) return this.older[part]?.request(value);
    return { method: "session/set_config_option", params: { configId: option.id, value } };
  }

  /** What is in force now. */
  get now(): ChatOptions {
    const chosen = (part: Part) => {
      const value = this.find(part)?.currentValue ?? this.older[part]?.current;
      return typeof value === "string" ? value : undefined;
    };
    return { model: chosen("model"), effort: chosen("effort"), permissionMode: chosen("permissionMode") };
  }

  /** The same for the window. */
  get info(): Partial<ChatInfo> {
    const { model, effort, permissionMode = "" } = this.now;
    const efforts = this.choices("effort").map(({ value }) => value);
    const modes = this.choices("permissionMode");
    const models = this.choices("model");
    return {
      ...{ model, effort, permissionMode, modes: modes.map(({ value }) => value) },
      modeNames: Object.fromEntries(modes.map(({ value, name }) => [value, name])),
      // The agent tells the efforts only of the model that is in force, and it may do so without naming models.
      efforts,
      hasNoModels: models.length === 0,
      models: models.map(({ value, name, description }) => ({
        ...{ id: value, name },
        ...(description ? { description } : {}),
      })),
    };
  }

  private choices(part: Part): Choice[] {
    const option = this.find(part);
    return option ? choicesOf(option) : (this.older[part]?.choices ?? []);
  }

  private find(part: Part): ConfigOption | undefined {
    return this.options.find(({ category, type }) => type === "select" && category === CATEGORIES[part]);
  }
}

const choicesOf = ({ options }: ConfigOption): Choice[] =>
  options?.flatMap((one) => ("options" in one ? one.options : [one])) ?? [];
