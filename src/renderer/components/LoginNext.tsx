import { aboutAgent } from "@shared/agents";
import type { AgentCheck, SessionChoice } from "@shared/session-choice";
import { t } from "@shared/texts";
import type { TerminalTab } from "@shared/types";
import { useCallback, useEffect, useState } from "react";
import { goOnAfterLogin } from "../login";
import { send, showError, useView } from "../state";

/** Asks the agent when the command of the login has ended, when the user comes back to the tab, and on request. */
function useLoginCheck(tabId: string) {
  const isWorking = useView((view) => view.tabStates[tabId] === "working");
  const [check, setCheck] = useState<AgentCheck>();
  /** Before the login has even begun, nobody has to hear that it is missing. */
  const [isTold, setTold] = useState(false);
  const [isAsking, setAsking] = useState(false);
  const look = useCallback(
    (isSaid = false) => goOnAfterLogin(tabId, isSaid).then((result) => result && setCheck(result), showError),
    [tabId],
  );
  useEffect(() => {
    if (!isWorking) void look();
    // What the agent has said before is not true any more.
    else setCheck(undefined);
    if (isWorking) setTold(true);
  }, [isWorking, look]);
  const ask = () => {
    setTold(true);
    setAsking(true);
    void look(true).finally(() => setAsking(false));
  };
  return { check: isTold ? check : undefined, isAsking, ask };
}

function Line({ tab, next }: { tab: TerminalTab; next: SessionChoice }) {
  const account = useView((view) => view.app?.accounts.find(({ id }) => id === next.accountId)?.name);
  const { check, isAsking, ask } = useLoginCheck(tab.id);
  const { states, views, afterLogin, loggedIn } = t().session;
  const words = [aboutAgent(next.provider).name, account, views[next.view].toLowerCase()].filter(Boolean);
  const problem = check && check.state !== "ready" ? (check.reason ?? states[check.state]) : undefined;
  const state = isAsking ? states.checking : problem;
  return (
    <section className="login-next" aria-label={t().session.login}>
      <p className="login-next__text" aria-live="polite">
        {afterLogin(words.join(", "))}
        {state && <span className="login-next__state">{` ${state}`}</span>}
      </p>
      <button type="button" className="button" disabled={isAsking} onClick={ask}>
        {loggedIn}
      </button>
      <button type="button" className="button" onClick={() => send("forgetNext", tab.id)}>
        {t().words.cancel}
      </button>
    </section>
  );
}

/** Above a tab with a login: which session comes after it. */
export function LoginNext() {
  const tab = useView(({ app }) => {
    const id = app?.activeProjectId ? app.activeTabs[app.activeProjectId] : undefined;
    return app?.tabs.find((one) => one.id === id);
  });
  return tab?.kind === "terminal" && tab.next ? <Line key={tab.id} tab={tab} next={tab.next} /> : null;
}
