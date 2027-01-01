import { useEffect } from "react";
import { limitBars, limitsHint, openAccounts } from "../limit-sign";
import { send, useSettings, useView } from "../state";
import { useNow } from "./UsageView";

/** Two thin bars below the icon of a project: how full the limits are under which its agents work. */
export function LimitSign({ projectId }: { projectId: string }) {
  const app = useView((view) => view.app);
  const now = useNow();
  const isOn = useSettings().usageOnIcons;
  if (!app || !isOn) return null;
  const ids = openAccounts(app, projectId);
  const bars = limitBars(app, ids, now);
  if (bars.length === 0) return null;
  const hint = limitsHint(app, ids);
  return (
    <span className="limit-sign" role="img" aria-label={hint} title={hint}>
      {bars.map(({ id, percent, level }) => (
        <span key={id} className={`limit-sign__bar limit-sign__bar--${id} limit-sign__bar--${level}`}>
          <span className="limit-sign__fill" style={{ inlineSize: `${percent}%` }} />
        </span>
      ))}
    </span>
  );
}

/** An agent in a chat seldom tells its limits by itself. So the core is asked for those of all open agents, and reads what is old. */
export function LimitKeeper() {
  const ids = useView(({ app }) => (app ? openAccounts(app).join(" ") : ""));
  const now = useNow();
  useEffect(() => {
    if (ids && now && !document.hidden) send("refreshLimits", ids.split(" "));
  }, [ids, now]);
  return null;
}
