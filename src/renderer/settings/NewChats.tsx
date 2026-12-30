import { aboutAgent, type ProviderId } from "@shared/agents";
import { t } from "@shared/texts";
import { namesOfModes } from "@shared/texts/names";
import type { AgentChoices, ChatModel, NewChat, Settings } from "@shared/types";
import { agreesToEverything } from "../chat/ChatOptions";
import { IconButton } from "../components/IconButton";
import { changeSettings, settingsNow, showError, useSettings } from "../state";

type Known = AgentChoices | undefined;
interface Option {
  id: string;
  name: string;
}

export function withoutNewChats(all: Settings["newChats"], provider: ProviderId): Settings["newChats"] {
  const { [provider]: _, ...others } = all;
  return others;
}

/** Only what is chosen is kept: everything else the agent decides by its own settings. */
function choose(provider: ProviderId, patch: NewChat): void {
  const { newChats } = settingsNow();
  const all = Object.entries({ ...newChats[provider], ...patch }).filter(([, value]) => value);
  const others = withoutNewChats(newChats, provider);
  changeSettings({ newChats: all.length > 0 ? { ...others, [provider]: Object.fromEntries(all) } : others });
}

interface FieldProps {
  label: string;
  /** Empty: as in the agent. */
  value: string | undefined;
  /** What that comes to, if the app knows it. */
  usual?: string;
  options: Option[];
  onChange(id: string): void;
}

function Field({ label, value = "", usual, options, onChange }: FieldProps) {
  const isKnown = !value || options.some(({ id }) => id === value);
  return (
    <label className="form__row">
      {label}
      <select className="field" value={value} onChange={({ target }) => onChange(target.value)}>
        <option value="">{usual ?? t().chat.asInAgent}</option>
        {/* The agent may have had it once, or under another account. */}
        {!isKnown && <option value={value}>{value}</option>}
        {options.map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}

/** The modes the app knows, or those the agent has told when it ran. */
function Permissions({ provider, known, chosen }: { provider: ProviderId; known: Known; chosen: NewChat }) {
  const { modes, followsSettings } = aboutAgent(provider);
  const isOwn = modes.length > 0;
  const names: Record<string, string> = isOwn ? namesOfModes(provider) : (known?.modeNames ?? {});
  // The first one stands for the settings of the agent, so it is what happens without a choice.
  const own = followsSettings ? modes[0] : undefined;
  const all = (isOwn ? [...modes] : (known?.modes ?? [])).filter((id) => id !== own);
  if (all.length === 0) return null;
  const change = async (permissionMode: string) => {
    if (permissionMode === "bypassPermissions" && !(await agreesToEverything(true))) return;
    choose(provider, { permissionMode });
  };
  return (
    <Field
      label={t().chat.permissions}
      value={chosen.permissionMode}
      usual={own && names[own]}
      options={all.map((id) => ({ id, name: names[id] ?? id }))}
      onChange={(id) => change(id).catch(showError)}
    />
  );
}

/** The levels of a model; without a choice those of the one the agent takes by itself. */
function effortsOf(known: Known, model: string | undefined): string[] {
  const isMeant = ({ id, isDefault }: ChatModel) => (model ? id === model : isDefault);
  return known?.models.find(isMeant)?.efforts ?? known?.efforts ?? [];
}

/** What the new chats of an agent begin with. */
export function NewChats({ provider, known }: { provider: ProviderId; known: Known }) {
  const chosen = useSettings().newChats[provider];
  const { model, effort } = chosen ?? {};
  const words = t().settings.agents;
  const efforts = effortsOf(known, model);
  const changeModel = (id: string) => {
    const isLeft = !effort || effortsOf(known, id).includes(effort);
    choose(provider, { model: id, ...(isLeft ? {} : { effort: "" }) });
  };
  return (
    <fieldset className="agents__fields" aria-label={words.newChats}>
      <h5 className="agents__part">
        {words.newChats}
        {chosen && (
          <IconButton
            icon="undo"
            label={t().settings.resetOne(words.newChats)}
            title={t().settings.reset}
            onClick={() => changeSettings({ newChats: withoutNewChats(settingsNow().newChats, provider) })}
          />
        )}
      </h5>
      <Permissions {...{ provider, known }} chosen={chosen ?? {}} />
      {(known?.models.length || model) && (
        <Field label={t().chat.model} value={model} options={known?.models ?? []} onChange={changeModel} />
      )}
      {(efforts.length > 0 || effort) && (
        <Field
          label="Effort"
          value={effort}
          options={efforts.map((id) => ({ id, name: id }))}
          onChange={(id) => choose(provider, { effort: id })}
        />
      )}
      <p className="setting__hint">{known ? words.newChatsHint : words.afterFirst}</p>
    </fieldset>
  );
}
