import { aboutAgent, agentsOn, type ProviderId } from "@shared/agents";
import { t } from "@shared/texts";
import { useSettings } from "../state";

/** Of those the user works with, the ones a list is for. */
const AgentOptions = ({ isFor = () => true }: { isFor?(id: ProviderId): boolean }) =>
  agentsOn(useSettings())
    .filter(isFor)
    .map((id) => (
      <option key={id} value={id}>
        {aboutAgent(id).name}
      </option>
    ));

interface Props {
  value: ProviderId;
  onChange(provider: ProviderId): void;
  isFor?(id: ProviderId): boolean;
}

export function AgentSelect({ value, onChange, isFor }: Props) {
  return (
    <select
      className="field"
      aria-label={t().profiles.agent}
      value={value}
      onChange={(event) => onChange(event.target.value as ProviderId)}
    >
      <AgentOptions isFor={isFor} />
    </select>
  );
}

interface FilterProps {
  value: ProviderId | undefined;
  onChange(provider: ProviderId | undefined): void;
}

/** One agent or all of them. */
export function AgentFilter({ value = "" as ProviderId, onChange }: FilterProps) {
  return (
    <select
      className="field"
      aria-label={t().profiles.agent}
      value={value}
      onChange={(event) => onChange((event.target.value || undefined) as ProviderId | undefined)}
    >
      <option value="">{t().past.allAgents}</option>
      <AgentOptions />
    </select>
  );
}
