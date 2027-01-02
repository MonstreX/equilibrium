import { firstWords, type GitPullWanted, type GitPullWay, type GitToPull, withoutPush } from "@shared/pull-request";
import { t } from "@shared/texts";
import type { Project } from "@shared/types";
import { useEffect, useId, useRef, useState } from "react";
import { Modal } from "../components/Dialogs";
import { bridge, send, showError } from "../state";
import { stopWriting, typeOver } from "./agent-message";
import { stopGit, useGitWork } from "./git-work";
import { MessageButton } from "./MessageButton";
import { PullContent } from "./PullContent";
import { askPull, changeWords, type PullReasons, sendPull, usePullAsked, usePullWords, whyNot } from "./pull";

/** More names would hide the rest. */
const NAMES = 3;

interface FieldsProps {
  projectId: string;
  what: GitToPull;
  /** Where the words are kept. */
  place: string;
  hasDraft: boolean;
}

/** The title and the description, by the user or by an agent. */
function Fields({ projectId, what, place, hasDraft }: FieldsProps) {
  const words = t().gitPanel;
  const own = usePullWords((all) => all[place]);
  const first = firstWords(what);
  const [nameId, textId] = [useId(), useId()];
  const [nameField, textField] = [useRef<HTMLInputElement>(null), useRef<HTMLTextAreaElement>(null)];
  useEffect(() => () => stopWriting(place), [place]);
  const put = (answer: string) => {
    const [title, ...rest] = answer.split("\n");
    const text = rest.join("\n").trim();
    if (!typeOver(nameField.current, title)) changeWords(place, { title });
    if (!typeOver(textField.current, text)) changeWords(place, { text });
  };
  return (
    <>
      <label className="git-note" htmlFor={nameId}>
        {words.pullName}
      </label>
      <div className="commit-box__field">
        <input
          id={nameId}
          ref={nameField}
          className="field pull__name"
          data-first-focus
          value={own?.title ?? first.title}
          onChange={({ target }) => changeWords(place, { title: target.value })}
        />
        <MessageButton
          {...{ projectId, place, put }}
          label={words.pullAgent}
          what={{ kind: "pull", base: what.baseHash, hash: what.hash }}
          reason={what.total === 0 ? words.pullNone : undefined}
        />
      </div>
      <label className="git-note" htmlFor={textId}>
        {words.pullText}
      </label>
      <textarea
        id={textId}
        ref={textField}
        className="field pull__text"
        value={own?.text ?? first.text}
        onChange={({ target }) => changeWords(place, { text: target.value })}
      />
      {hasDraft && (
        <label className="commit-box__amend">
          <input
            type="checkbox"
            checked={own?.isDraft ?? false}
            onChange={({ target }) => changeWords(place, { isDraft: target.checked })}
          />
          {words.pullDraft}
        </label>
      )}
    </>
  );
}

interface ButtonsProps {
  projectId: string;
  reasons: PullReasons;
  /** Some commits are not on the server yet. */
  isUnsent: boolean;
  onSend(how: GitPullWanted["how"]): void;
  onClose(): void;
}

/** The only three ways to send something from here. The one that does most is the main one. */
function Buttons({ projectId, reasons, isUnsent, onSend, onClose }: ButtonsProps) {
  const words = t().gitPanel;
  const work = useGitWork((all) => all[projectId]?.work);
  const names = { push: words.names.push, request: words.pullOnly, both: words.pullBoth };
  const main = (["both", "request", "push"] as const).find((how) => !reasons[how]);
  return (
    <div className="modal__buttons">
      {work ? (
        <>
          <p className="git-note" role="status">
            {words.works[work]}
          </p>
          <button type="button" className="button" onClick={() => stopGit(projectId)}>
            {t().words.stop}
          </button>
        </>
      ) : (
        <button type="button" className="button" onClick={onClose}>
          {t().words.cancel}
        </button>
      )}
      {(["push", "request", "both"] as const).map((how) => (
        <button
          key={how}
          type="button"
          className={`button${how === main ? " button--main" : ""}`}
          disabled={work !== undefined || reasons[how] !== undefined}
          title={reasons[how] ?? (how === "request" && isUnsent ? words.pullOnlyHint : undefined)}
          onClick={() => onSend(how)}
        >
          {names[how]}
        </button>
      ))}
    </div>
  );
}

/** What the user has to know before they send. */
function Notes({ what, way, isMoved }: { what: GitToPull; way?: GitPullWay; isMoved: boolean }) {
  const words = t().gitPanel;
  const { uncommitted, behind, isMain, branch } = what;
  const names = uncommitted.slice(0, NAMES).join(", ");
  return (
    <>
      {isMoved && (
        <p className="git-note git-note--warning" role="alert">
          {words.pullMoved}
        </p>
      )}
      {isMain && <p className="git-note git-note--warning">{words.pullMain(branch)}</p>}
      {behind > 0 && <p className="git-note git-note--warning">{words.isBehind(behind)}</p>}
      {uncommitted.length > 0 && (
        <p className="git-note git-note--warning">{words.pullLeft(names, uncommitted.length - NAMES)}</p>
      )}
      {way?.why && <p className="git-note">{way.why}</p>}
      {way?.kind === "server" && <p className="git-note">{words.pullByServer}</p>}
    </>
  );
}

function Made({ url, onClose }: { url: string; onClose(): void }) {
  return (
    <Modal title={t().gitPanel.pullMade} onClose={onClose}>
      <p className="git-note">{url}</p>
      <div className="modal__buttons">
        <button type="button" className="button" onClick={onClose}>
          {t().words.close}
        </button>
        <button type="button" className="button button--main" data-first-focus onClick={() => send("openLink", url)}>
          {t().words.open}
        </button>
      </div>
    </Modal>
  );
}

/** The one place where a pull request is made: everything that would go is shown here, and nothing else goes. */
export function PullDialog({ project, what: all, onClose }: { project: Project; what: GitToPull; onClose(): void }) {
  const words = t().gitPanel;
  const { remote, branch, hash, sent, base, baseHash, bases } = all;
  /** Only what the server has is shown, for a pull request without a Push. */
  const [wantsSent, setWantsSent] = useState(false);
  const isPart = wantsSent && all.onServer !== undefined;
  const what = isPart ? withoutPush(all) : all;
  const [way, setWay] = useState<GitPullWay>();
  /** The commits that were shown when something had changed. */
  const [seen, setSeen] = useState<ReadonlySet<string> | null>(null);
  const [made, setMade] = useState<string>();
  const place = `pull ${project.id} ${branch}`;
  const own = usePullWords((every) => every[place]);
  useEffect(() => {
    let isCurrent = true;
    bridge.invoke("gitPullWay", project.id, remote, branch).then((read) => {
      if (isCurrent) setWay(read);
    }, showError);
    return () => {
      isCurrent = false;
    };
  }, [project.id, remote, branch]);
  const title = own?.title ?? firstWords(what).title;
  const text = own?.text ?? firstWords(what).text;
  const onSend = async (how: GitPullWanted["how"]) => {
    // It has less than what is shown: that is shown first.
    if (how === "request" && all.onServer && !isPart) return setWantsSent(true);
    const shown = { remote, branch, hash, base, baseHash, ...(sent && { sent }) };
    const fields = { title, text, isDraft: own?.isDraft ?? false };
    const end = await sendPull(project.id, { how, way: way?.kind ?? "server", shown, ...fields });
    if (end?.kind === "moved") {
      await askPull(project.id, base);
      setSeen(new Set(all.commits.map((commit) => commit.hash)));
      setWantsSent(false);
      return;
    }
    // After a failure a part may be done: what is left to do is shown.
    if (!end) return askPull(project.id, base);
    if (how !== "push") usePullWords.setState({ [place]: undefined });
    if (end.kind === "created") setMade(end.url);
    else onClose();
  };
  if (made) return <Made url={made} onClose={onClose} />;
  const hasFields = way?.kind !== "server" && !way?.open;
  return (
    <Modal title={words.pullFrom(branch)} look="pull" onClose={onClose}>
      <label className="pull__base">
        {words.pullInto}
        <select className="field" value={base} onChange={({ target }) => void askPull(project.id, target.value)}>
          {bases.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </label>
      <div className="pull">
        <div className="pull__part">
          <Notes what={what} way={way} isMoved={seen !== null} />
          {isPart && (
            <p className="git-note git-note--warning" role="alert">
              {words.pullPart}{" "}
              <button type="button" className="button" onClick={() => setWantsSent(false)}>
                {words.pullWhole}
              </button>
            </p>
          )}
          {way?.open && (
            <p className="git-note">
              {words.pullOpen(way.open.number, way.open.title)}{" "}
              <button type="button" className="button" onClick={() => way.open && send("openLink", way.open.url)}>
                {words.pullShow}
              </button>
            </p>
          )}
          {hasFields && <Fields {...{ what, place }} projectId={project.id} hasDraft={way?.kind === "gh"} />}
        </div>
        <PullContent projectId={project.id} what={what} seen={seen} />
      </div>
      <Buttons
        projectId={project.id}
        reasons={whyNot(what, way, title, isPart)}
        isUnsent={what.unsent > 0}
        onSend={(how) => void onSend(how)}
        onClose={onClose}
      />
    </Modal>
  );
}

/** The window, if it is wanted in this project. */
export function PullAsked({ project }: { project: Project }) {
  const what = usePullAsked((all) => all[project.id]);
  return (
    what && (
      <PullDialog project={project} what={what} onClose={() => usePullAsked.setState({ [project.id]: undefined })} />
    )
  );
}
