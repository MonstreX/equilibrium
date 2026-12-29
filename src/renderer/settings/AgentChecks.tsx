import { aboutAgent, allAgents, type ProviderId } from "@shared/agents";
import { t } from "@shared/texts";
import { changeSettings, useSettings } from "../state";

/** The agents the app offers. One that is switched off keeps its tabs, accounts and conversations. */
export function AgentChecks() {
  const { agentsOff } = useSettings();
  const turn = (id: ProviderId, isOn: boolean) => {
    const others = agentsOff.filter((off) => off !== id);
    changeSettings({ agentsOff: isOn ? others : [...others, id] });
  };
  return (
    <fieldset className="setting__group" aria-label={t().settings.items.agentsOff}>
      {allAgents().map((id) => (
        <label key={id} className="form__check">
          <input
            type="checkbox"
            checked={!agentsOff.includes(id)}
            onChange={(event) => turn(id, event.target.checked)}
          />
          {aboutAgent(id).longName}
        </label>
      ))}
    </fieldset>
  );
}
