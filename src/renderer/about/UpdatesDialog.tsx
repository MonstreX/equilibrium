import type { AppFacts } from "@shared/api";
import { t } from "@shared/texts";
import { Modal } from "../components/Dialogs";
import { News } from "./News";
import { UpdateCard } from "./UpdateCard";
import { closeAbout, useAbout } from "./updates";

/** Whether there is a newer version, what can be done about it, and what is new in it and in this one. */
export function UpdatesWindow({ facts }: { facts?: AppFacts }) {
  const update = useAbout((view) => view.update);
  const release = update?.release;
  return (
    <Modal title={t().about.updates} onClose={closeAbout}>
      <div className="about">
        {facts && (
          <p className="remark">
            {update?.updated && !release ? t().about.updated(facts.version) : t().about.installed(facts.version)}
          </p>
        )}
        {update && <UpdateCard update={update} />}
        <div className="about__news">
          {release && <News version={release.version} notes={release.notes} />}
          {facts && <News version={facts.version} notes={facts.notes} />}
        </div>
      </div>
    </Modal>
  );
}
