import { accountFor } from "@shared/accounts";
import { aboutAgent } from "@shared/agents";
import { t } from "@shared/texts";
import type { ChatItem, ChatTab, Project } from "@shared/types";
import { useStates } from "../agent-checks";
import type { Worker } from "../choices";
import { loginFor } from "../login";
import { send, showError, useView } from "../state";

type Need = "login" | "install";

/** What is missing, if the last thing in the conversation says so. */
export function neededIn(items: ChatItem[]): Need | undefined {
  const last = items.findLast((item) => item.type !== "user" || !item.queued);
  return last?.type === "notice" ? last.needs : undefined;
}

const useWorker = ({ provider, ...tab }: ChatTab): Worker => {
  const account = useView(({ app }) => (app ? accountFor(app, { provider, ...tab }, provider) : undefined));
  return { provider, account };
};

interface Props {
  tab: ChatTab;
  project: Project;
  need: Need;
}

/** What the user can do about it, in place of only an error. */
function Ways({ tab, project, need }: Props) {
  const worker = useWorker(tab);
  const { installPage } = aboutAgent(tab.provider);
  if (need === "login") {
    return (
      <button
        type="button"
        className="button button--main"
        onClick={() => loginFor(project, worker, "chat", tab.id).catch(showError)}
      >
        {t().session.login}
      </button>
    );
  }
  return (
    installPage && (
      <button type="button" className="button button--main" onClick={() => send("openLink", installPage)}>
        {t().session.install}
      </button>
    )
  );
}

/** Below a conversation in which nobody can answer. */
export function Needs(props: Props) {
  const { tab, need } = props;
  const { provider, account } = useWorker(tab);
  const { states } = t().session;
  const who = [aboutAgent(provider).name, account?.name].filter(Boolean).join(", ");
  return (
    <section className="ask chat__needs" aria-label={who}>
      <h3 className="ask__title">{`${who}: ${need === "login" ? states.loggedOut : states.missing}`}</h3>
      <p className="ask__reason">{need === "login" ? t().chooser.afterLogin : t().chooser.afterInstall}</p>
      <div className="ask__buttons">
        <Ways {...props} />
        {need === "install" && (
          <button type="button" className="button" onClick={() => send("chatRestart", tab.id)}>
            {t().words.startAgain}
          </button>
        )}
      </div>
    </section>
  );
}

/** The conversation could not even be read. The agent itself says whether something is missing. */
export function FailedWays({ tab, project }: { tab: ChatTab; project: Project }) {
  const worker = useWorker(tab);
  const state = useStates(project, [worker])(worker)?.state;
  if (state !== "loggedOut" && state !== "missing") return null;
  return <Ways {...{ tab, project }} need={state === "missing" ? "install" : "login"} />;
}
