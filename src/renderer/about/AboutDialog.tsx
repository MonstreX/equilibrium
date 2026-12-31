import type { AppFacts } from "@shared/api";
import { APP_NAME } from "@shared/name";
import { t } from "@shared/texts";
import { HOME_PAGE } from "@shared/updates";
import { useEffect, useState } from "react";
import logo from "../../../resources/logo/equilibrium.png";
import { Modal } from "../components/Dialogs";
import { bridge, send, showError } from "../state";
import { dayOf } from "./News";
import { UpdatesWindow } from "./UpdatesDialog";
import { closeAbout, openUpdates, useAbout } from "./updates";

const COPYRIGHT = "© 2026 MonstreX";

/** The window about the app or that with its updates, whichever is open. */
export function AboutDialog() {
  const page = useAbout((view) => view.page);
  return page ? <Opened page={page} /> : null;
}

function Opened({ page }: { page: "about" | "updates" }) {
  const [facts, setFacts] = useState<AppFacts>();
  useEffect(() => {
    bridge.invoke("appFacts").then(setFacts, showError);
  }, []);
  return page === "about" ? <AboutWindow facts={facts} /> : <UpdatesWindow facts={facts} />;
}

function Head({ facts }: { facts?: AppFacts }) {
  const build = facts && [t().about.version(facts.version), facts.commit].filter(Boolean).join(" · ");
  return (
    <header className="about__head">
      <img className="about__logo" src={logo} alt="" />
      <div>
        <p className="about__name">{APP_NAME}</p>
        {/* It may be copied into a report of a defect. */}
        <p className="about__version">{build}</p>
        <p className="remark">{facts?.notes && t().about.published(dayOf(facts.notes))}</p>
      </div>
      <p className="about__what">{t().about.what}</p>
    </header>
  );
}

function Foot() {
  const pages = [
    { name: t().about.licence, url: `${HOME_PAGE}/blob/main/LICENSE` },
    { name: t().about.source, url: HOME_PAGE },
    { name: t().about.report, url: `${HOME_PAGE}/issues/new` },
  ];
  return (
    <footer className="about__foot">
      <span className="remark">{COPYRIGHT}</span>
      {pages.map(({ name, url }) => (
        <button key={url} type="button" className="about__link" onClick={() => send("openLink", url)}>
          {name}
        </button>
      ))}
      <button type="button" className="about__link" title={t().about.logsHint} onClick={() => send("openLogs")}>
        {t().about.openLogs}
      </button>
    </footer>
  );
}

/** The app, its version and where more is to be found. */
function AboutWindow({ facts }: { facts?: AppFacts }) {
  return (
    <Modal title={t().about.title} onClose={closeAbout}>
      <div className="about">
        <Head facts={facts} />
        <button type="button" className="button about__updates" onClick={openUpdates}>
          {t().about.openUpdates}
        </button>
        <Foot />
      </div>
    </Modal>
  );
}
