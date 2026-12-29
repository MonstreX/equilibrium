import { t } from "@shared/texts";
import { namesOfModes } from "@shared/texts/names";
import type { ChatInfo, ProviderId } from "@shared/types";
import { ask, bridge, showError } from "../state";

/** The agent tells what is in force a moment after its start. */
const UNKNOWN = "…";
const DEFAULT_SIGN = "★";

interface SelectProps {
  label: string;
  value: string;
  options: { id: string; name: string; isDefault?: boolean }[];
  onChange(id: string): void;
}

function Choice({ name, isDefault }: { name: string; isDefault?: boolean }) {
  return (
    <>
      <span className="composer__chosen">{name}</span>
      {isDefault && <span className="composer__default">{DEFAULT_SIGN}</span>}
    </>
  );
}

/** Drawn by the page and not by Windows, so its entries may have colours. */
function Select({ label, value, options, onChange }: SelectProps) {
  const chosen = options.find(({ id }) => id === value);
  return (
    <select
      className="composer__select"
      aria-label={label}
      title={options.some(({ isDefault }) => isDefault) ? `${label} (${DEFAULT_SIGN} ${t().chat.isDefault})` : label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      <button type="button">
        <Choice name={chosen?.name ?? (value || UNKNOWN)} isDefault={chosen?.isDefault} />
      </button>
      {!chosen && <option value={value}>{value || UNKNOWN}</option>}
      {options.map(({ id, name, isDefault }) => (
        <option key={id} value={id}>
          <Choice name={name} isDefault={isDefault} />
        </option>
      ))}
    </select>
  );
}

/** An agent that asks nothing any more may do anything to the computer. */
export const agreesToEverything = (): Promise<boolean> =>
  ask({ title: t().chat.allowAllTitle, text: t().chat.allowAllText, action: t().chat.allowAll });

/** The name of a mode; "as in the settings" with what they come to. */
export function modeName(provider: ProviderId, { usualMode, modeNames }: ChatInfo, mode: string): string {
  const names = modeNames ?? namesOfModes(provider);
  const name = names[mode] ?? mode;
  return mode === "default" && usualMode ? `${name}: ${names[usualMode]}` : name;
}

/** Model, effort and permissions, right under the message. */
export function ChatOptions({ info, provider }: { info: ChatInfo; provider: ProviderId }) {
  const { tabId, models, model = "", effort = "", permissionMode, modes } = info;
  const configure = async (patch: { model?: string; effort?: string; permissionMode?: string }) => {
    if (patch.permissionMode === "bypassPermissions" && !(await agreesToEverything())) return;
    await bridge.invoke("chatConfigure", tabId, patch);
  };
  const change = (patch: Parameters<typeof configure>[0]) => configure(patch).catch(showError);
  const { efforts = info.efforts ?? [], defaultEffort } = models.find(({ id }) => id === model) ?? {};
  return (
    <div className="composer__options">
      {!info.hasNoModels && (
        <Select label={t().chat.model} value={model} options={models} onChange={(id) => change({ model: id })} />
      )}
      {(efforts.length > 0 || effort) && (
        <Select
          label="Effort"
          value={effort}
          options={efforts.map((id) => ({ id, name: id, isDefault: id === defaultEffort }))}
          onChange={(id) => change({ effort: id })}
        />
      )}
      {modes.length > 0 && (
        <Select
          label={t().chat.permissions}
          value={permissionMode}
          options={modes.map((id) => ({ id, name: modeName(provider, info, id) }))}
          onChange={(id) => change({ permissionMode: id })}
        />
      )}
    </div>
  );
}
