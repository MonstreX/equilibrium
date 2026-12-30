import { t } from "@shared/texts";
import { namesOfModes } from "@shared/texts/names";
import type { ChatInfo, ProviderId } from "@shared/types";
import { ask, bridge, showError } from "../state";

/** The agent tells what is in force a moment after its start. */
export const UNKNOWN = "…";
export const DEFAULT_SIGN = "★";

interface SelectProps {
  label: string;
  value: string;
  options: { id: string; name: string }[];
  onChange(id: string): void;
}

/** Drawn by the page and not by Windows, so its entries may have colours. */
function Select({ label, value, options, onChange }: SelectProps) {
  const chosen = options.find(({ id }) => id === value);
  return (
    <select
      className="composer__select"
      aria-label={label}
      title={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      <button type="button">
        <span className="composer__chosen">{chosen?.name ?? (value || UNKNOWN)}</span>
      </button>
      {!chosen && <option value={value}>{value || UNKNOWN}</option>}
      {options.map(({ id, name }) => (
        <option key={id} value={id}>
          {name}
        </option>
      ))}
    </select>
  );
}

/** An agent that asks nothing any more may do anything to the computer. `forNew`: in all of its new chats. */
export function agreesToEverything(forNew = false): Promise<boolean> {
  const { allowAllTitle, allowAllText, allowAllNew, allowAll } = t().chat;
  return ask({ title: allowAllTitle, text: forNew ? allowAllNew : allowAllText, action: allowAll });
}

/** The name of a mode; "as in the settings" with what they come to. */
export function modeName(provider: ProviderId, { usualMode, modeNames }: ChatInfo, mode: string): string {
  const names = modeNames ?? namesOfModes(provider);
  const name = names[mode] ?? mode;
  return mode === "default" && usualMode ? `${name}: ${names[usualMode]}` : name;
}

/** How much the agent may do, right under the message. */
export function Permissions({ info, provider }: { info: ChatInfo; provider: ProviderId }) {
  const { tabId, permissionMode, modes } = info;
  const change = async (mode: string) => {
    if (mode === "bypassPermissions" && !(await agreesToEverything())) return;
    await bridge.invoke("chatConfigure", tabId, { permissionMode: mode });
  };
  if (modes.length === 0) return null;
  return (
    <Select
      label={t().chat.permissions}
      value={permissionMode}
      options={modes.map((id) => ({ id, name: modeName(provider, info, id) }))}
      onChange={(id) => change(id).catch(showError)}
    />
  );
}
