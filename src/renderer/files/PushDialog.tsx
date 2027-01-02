import type { GitToPush } from "@shared/git";
import { t } from "@shared/texts";
import type { Project } from "@shared/types";
import { Modal } from "../components/Dialogs";
import { CommitText } from "./CommitText";
import { push } from "./git-work";
import { askPull } from "./pull";

interface Props {
  project: Project;
  what: GitToPush;
  onClose(): void;
}

/** Shows what would leave this computer. Exactly this goes, also if there are new commits meanwhile. */
export function PushDialog({ project, what, onClose }: Props) {
  const { remote, branch, commits, total, isNew, behind } = what;
  const words = t().gitPanel;
  const isNothing = total === 0 && !isNew;
  const left = total - commits.length;
  return (
    <Modal title={words.pushTitle(`${remote}/${branch}`)} onClose={onClose}>
      {isNew && <p className="git-note">{words.isNew}</p>}
      {behind > 0 && <p className="git-note git-note--warning">{words.isBehind(behind)}</p>}
      <h3 className="git-note">{isNothing ? words.nothingToPush : words.commitsToPush(total)}</h3>
      {commits.length > 0 && (
        <ul className="commit-list">
          {commits.map((commit) => (
            <li key={commit.hash}>
              <CommitText commit={commit} />
            </li>
          ))}
        </ul>
      )}
      {left > 0 && <p className="git-note">{words.andMore(left)}</p>}
      <div className="modal__buttons">
        <button type="button" className="button" onClick={onClose}>
          {t().words.cancel}
        </button>
        <button
          type="button"
          className="button"
          onClick={() => {
            onClose();
            void askPull(project.id);
          }}
        >
          {words.pullMenu}
        </button>
        <button
          type="button"
          className="button button--main"
          data-first-focus
          disabled={isNothing}
          onClick={() => {
            onClose();
            void push(project, what);
          }}
        >
          {words.names.push}
        </button>
      </div>
    </Modal>
  );
}
