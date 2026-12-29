import { distroOf } from "@shared/env";
import { t } from "@shared/texts";
import { useEffect, useState } from "react";
import { bridge, changeSettings, showError, useSettings } from "../state";

/** WSL systems that can be opened from the menu "+". */
export function Distros() {
  const { hiddenDistros } = useSettings();
  const [distros, setDistros] = useState<string[] | null>(null);
  useEffect(() => {
    bridge.invoke("listEnvs").then((envs) => setDistros(envs.flatMap((env) => distroOf(env) ?? [])), showError);
  }, []);
  const show = (name: string, visible: boolean) => {
    const others = hiddenDistros.filter((hidden) => hidden !== name);
    changeSettings({ hiddenDistros: visible ? others : [...others, name] });
  };
  if (distros?.length === 0) return <p className="remark">{t().settings.noDistros}</p>;
  return (
    <fieldset className="setting__group" aria-label={t().settings.items.hiddenDistros}>
      {distros?.map((name) => (
        <label key={name} className="form__check">
          <input
            type="checkbox"
            checked={!hiddenDistros.includes(name)}
            onChange={(event) => show(name, event.target.checked)}
          />
          {name}
        </label>
      ))}
    </fieldset>
  );
}
