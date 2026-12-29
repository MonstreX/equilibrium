import { perLanguage, t } from "@shared/texts";
import type { Release, UpdateState } from "@shared/updates";
import type { ReactNode } from "react";
import { ask, send, useView } from "../state";
import { isBusy } from "../terminal/pane-actions";
import { dayOf } from "./News";
import { closeAbout } from "./updates";

const MEGABYTE = 1024 ** 2;
const time = perLanguage((language) => new Intl.DateTimeFormat(language, { dateStyle: "medium", timeStyle: "short" }));

/** Everything in the app ends with the restart, so work that goes on is asked about. */
async function restart(): Promise<void> {
  const { busyTitle, busyText, restart: action } = t().about;
  const tabs = useView.getState().app?.tabs ?? [];
  if (isBusy(tabs) && !(await ask({ title: busyTitle, text: busyText, action }))) return;
  send("restartToUpdate");
}

function postpone(): void {
  send("postponeUpdate");
  closeAbout();
}

function Button({ children, onClick, isMain }: { children: ReactNode; onClick(): void; isMain?: boolean }) {
  return (
    <button type="button" className={`button${isMain ? " button--main" : ""}`} onClick={onClick}>
      {children}
    </button>
  );
}

const lastCheck = (checkedAt: number) =>
  checkedAt ? t().about.lastCheck(time().format(checkedAt)) : t().about.neverChecked;

function Available({ release, checkedAt }: { release: Release; checkedAt: number }) {
  const { notes, file, page } = release;
  const size = file ? t().about.megabytes(Math.round(file.size / MEGABYTE)) : "";
  return (
    <>
      <p className="update__title">{t().about.available(release.version)}</p>
      <p className="remark">{t().about.from(notes ? dayOf(notes) : "", size)}</p>
      {!file && <p>{t().about.byHand}</p>}
      <div className="update__buttons">
        <Button onClick={postpone}>{t().about.postpone}</Button>
        {file && <Button onClick={() => send("openLink", page)}>{t().about.openRelease}</Button>}
        <Button isMain onClick={() => (file ? send("loadUpdate") : send("openLink", page))}>
          {file ? t().about.update : t().about.openRelease}
        </Button>
      </div>
      {/* There may be a still newer one by now. */}
      <p className="update__again remark">
        {lastCheck(checkedAt)}
        <button type="button" className="about__link" onClick={() => send("checkUpdates")}>
          {t().about.check}
        </button>
      </p>
    </>
  );
}

function Progress({ step, loaded }: UpdateState) {
  const percent = Math.floor(loaded * 100);
  const isLoading = step === "loading";
  const words = isLoading ? t().about.loading(percent) : t().about.placing;
  return (
    <>
      <p className="update__title">{words}</p>
      {/* Without a value it only moves: nobody knows how long the system takes. */}
      <progress className="update__progress" aria-label={words} max={100} value={isLoading ? percent : undefined} />
      {isLoading && (
        <div className="update__buttons">
          <Button onClick={() => send("cancelUpdate")}>{t().words.cancel}</Button>
        </div>
      )}
    </>
  );
}

function Ready({ version }: { version: string }) {
  return (
    <>
      <p className="update__title">{t().about.ready(version)}</p>
      <p className="remark">{t().about.readyHint}</p>
      <div className="update__buttons">
        <Button onClick={closeAbout}>{t().about.later}</Button>
        <Button isMain onClick={() => void restart()}>
          {t().about.restart}
        </Button>
      </div>
    </>
  );
}

function Nothing({ step, checkedAt }: UpdateState) {
  const isChecking = step === "checking";
  const last = lastCheck(checkedAt);
  return (
    <div className="update__line">
      <div>
        <p>{isChecking ? t().about.checking : step === "current" ? t().about.isNewest : last}</p>
        {step === "current" && <p className="remark">{last}</p>}
      </div>
      <button type="button" className="button" disabled={isChecking} onClick={() => send("checkUpdates")}>
        {t().about.check}
      </button>
    </div>
  );
}

function Step({ update }: { update: UpdateState }) {
  const { step, release } = update;
  if (!release || step === "checking") return <Nothing {...update} />;
  if (step === "loading" || step === "placing") return <Progress {...update} />;
  if (step === "ready") return <Ready version={release.version} />;
  return <Available release={release} checkedAt={update.checkedAt} />;
}

/** What is known about newer versions, and what can be done about it. */
export function UpdateCard({ update }: { update: UpdateState }) {
  const isNews = update.release !== null && update.step !== "checking";
  return (
    <div className={`update${isNews ? " update--news" : ""}`} role="status">
      <Step update={update} />
      {update.problem && <p className="update__problem">{update.problem}</p>}
    </div>
  );
}
