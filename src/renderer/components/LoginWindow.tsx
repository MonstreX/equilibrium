import { NO_PROJECT } from "@shared/accounts";
import { t } from "@shared/texts";
import type { TerminalTab } from "@shared/types";
import { send, useSettings, useView } from "../state";
import { TerminalView } from "../terminal/TerminalView";
import { useTheme } from "../theme";
import { Modal } from "./Dialogs";
import { LoginWay, useLoginAway, useLoginCheck } from "./LoginNext";

function Login({ tab }: { tab: TerminalTab }) {
  const settings = useSettings();
  const theme = useTheme();
  const { isAsking, state, ask } = useLoginCheck(tab.id);
  const away = useLoginAway(tab);
  const close = () => send("closeTab", tab.id);
  return (
    <Modal title={tab.title} look="list" onClose={close}>
      <p className="remark">{[t().session.loginAlone, away].filter(Boolean).join(" ")}</p>
      <div className="login-window" data-section="terminal">
        <TerminalView tab={tab} visible current settings={settings} theme={theme} />
      </div>
      <div className="modal__buttons">
        <span className="login-next__text login-next__state" aria-live="polite">
          {state}
        </span>
        <LoginWay tab={tab} />
        <button type="button" className="button" onClick={close}>
          {t().words.cancel}
        </button>
        <button type="button" className="button button--main" disabled={isAsking} onClick={ask}>
          {t().session.loggedIn}
        </button>
      </div>
    </Modal>
  );
}

/** A login that was opened in the settings: it needs no project and leaves no tab behind. */
export function LoginWindow() {
  const tab = useView(({ app }) =>
    app?.tabs.find((one): one is TerminalTab => one.kind === "terminal" && one.projectId === NO_PROJECT),
  );
  return tab ? <Login key={tab.id} tab={tab} /> : null;
}
