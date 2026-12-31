import { shellEnv } from "@shared/accounts";
import { aboutAgent } from "@shared/agents";
import { isServer } from "@shared/env";
import type { AgentCheck, SessionChoice } from "@shared/session-choice";
import { t } from "@shared/texts";
import type { TerminalTab } from "@shared/types";
import { useCallback, useEffect, useState } from "react";
import { envName } from "../accounts";
import { goOnAfterLogin } from "../login";
import { bridge, send, showError, useView } from "../state";

/** Asks the agent when the command of the login has ended, when the user comes back to the tab, and on request. */
export function useLoginCheck(tabId: string) {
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
  const { states } = t().session;
  const problem = isTold && check && check.state !== "ready" ? (check.reason ?? states[check.state]) : undefined;
  return { isAsking, ask, state: isAsking ? states.checking : problem };
}

/** The agent on a server has no browser there, so the user is the one who brings its address and the code together. */
export function useLoginAway({ shell, next }: TerminalTab): string | undefined {
  const env = shellEnv(shell);
  const { loginAway, loginThrough } = t().session;
  return isServer(env) ? (next?.byBrowser ? loginThrough : loginAway)(envName(env)) : undefined;
}

/** The other way to log in on a server, for an agent that has two: not every account accepts a code. */
export function LoginWay({ tab: { id, shell, next } }: { tab: TerminalTab }) {
  const [isChanging, setChanging] = useState(false);
  if (!next || !isServer(shellEnv(shell)) || !aboutAgent(next.provider).loginPort) return null;
  const { byBrowser, byCode } = t().session;
  const change = () => {
    setChanging(true);
    bridge
      .invoke("changeLogin", id, !next.byBrowser)
      .catch(showError)
      .finally(() => setChanging(false));
  };
  return (
    <button type="button" className="button" disabled={isChanging} onClick={change}>
      {next.byBrowser ? byCode : byBrowser}
    </button>
  );
}

function Line({ tab, next }: { tab: TerminalTab; next: SessionChoice }) {
  const account = useView((view) => view.app?.accounts.find(({ id }) => id === next.accountId)?.name);
  const { state, isAsking, ask } = useLoginCheck(tab.id);
  const away = useLoginAway(tab);
  const { views, afterLogin, loggedIn } = t().session;
  const words = [aboutAgent(next.provider).name, account, views[next.view].toLowerCase()].filter(Boolean);
  return (
    <section className="login-next" aria-label={t().session.login}>
      <p className="login-next__text" aria-live="polite">
        {[away, afterLogin(words.join(", "))].filter(Boolean).join(" ")}
        {state && <span className="login-next__state">{` ${state}`}</span>}
      </p>
      <LoginWay tab={tab} />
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
