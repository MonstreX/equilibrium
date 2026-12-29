import type { SiteAnswer, SiteRequest } from "@shared/api";
import { t } from "@shared/texts";
import { send, useView } from "../state";
import { useBrowser } from "./store";

const ANSWERS: SiteAnswer[] = ["once", "always", "deny"];

function Request({ request: { id, projectId, site, agent } }: { request: SiteRequest }) {
  const project = useView((view) => view.app?.projects.find((candidate) => candidate.id === projectId)?.name);
  return (
    <li className="site-request">
      <p className="site-request__text">
        {t().browser.asks(agent, project ?? "")} <strong>{site}</strong>
      </p>
      {ANSWERS.map((answer) => (
        <button
          key={answer}
          type="button"
          className={`button${answer === "once" ? " button--main" : ""}`}
          onClick={() => send("answerSite", id, answer)}
        >
          {t().browser[answer]}
        </button>
      ))}
    </li>
  );
}

/** Questions of agents about sites. They are above every tab: the agent may work in another project. */
export function SiteRequests() {
  const requests = useBrowser((view) => view.requests);
  return (
    <ul className="site-requests" aria-label={t().browser.requests} aria-live="polite">
      {requests.map((request) => (
        <Request key={request.id} request={request} />
      ))}
    </ul>
  );
}
