import type { AppFacts } from "@shared/api";
import { t } from "@shared/texts";
import { useEffect, useState } from "react";
import { bridge, send, showError } from "../state";

/** What a report of a defect needs: the build, and the folder with the logs. */
export function About({ id }: { id: string }) {
  const [facts, setFacts] = useState<AppFacts>();
  useEffect(() => {
    bridge.invoke("appFacts").then(setFacts, showError);
  }, []);
  return (
    <span className="setting__program">
      {facts && <span className="remark">{[facts.version, facts.commit].filter(Boolean).join(" · ")}</span>}
      <button id={id} type="button" className="button" onClick={() => send("openLogs")}>
        {t().settings.openLogs}
      </button>
    </span>
  );
}
