import type { AppFacts } from "@shared/api";
import { APP_NAME } from "@shared/name";
import { t } from "@shared/texts";
import { HOME_PAGE } from "@shared/updates";
import { useEffect, useState } from "react";
import logo from "../../../resources/logo/equilibrium.png";
import { Modal } from "../components/Dialogs";
import { bridge, send, showError } from "../state";
import { dayOf, News } from "./News";
import { UpdateCard } from "./UpdateCard";
import { closeAbout, useAbout } from "./updates";

const COPYRIGHT = "© 2026 MonstreX";

export function AboutDialog() {
  return useAbout(({ isOpen }) => isOpen) ? <AboutWindow /> : null;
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

/** The app, its version, and what is new in it or in the next one. */
function AboutWindow() {
  const [facts, setFacts] = useState<AppFacts>();
  const update = useAbout((view) => view.update);
  useEffect(() => {
    bridge.invoke("appFacts").then(setFacts, showError);
  }, []);
  const release = update?.release;
  return (
    <Modal title={t().about.title} onClose={closeAbout}>
      <div className="about">
        <Head facts={facts} />
        {update?.updated && facts && !release && <p>{t().about.updated(facts.version)}</p>}
        {update && <UpdateCard update={update} />}
        <div className="about__news">
          {release && <News version={release.version} notes={release.notes} />}
          {facts && <News version={facts.version} notes={facts.notes} />}
        </div>
        <Foot />
      </div>
    </Modal>
  );
}
