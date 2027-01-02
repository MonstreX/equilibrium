import type { GitDiff } from "@shared/git";
import type { GitToPull } from "@shared/pull-request";
import { t } from "@shared/texts";
import { useEffect, useMemo, useState } from "react";
import { languageOf } from "../code/language";
import { numbered } from "../code/lines";
import { bridge, showError } from "../state";
import { ChangeTree } from "./ChangeTree";
import { CommitText } from "./CommitText";
import { HunkView, Missing } from "./PatchView";
import { parsePatch } from "./patch";

/** The difference of the chosen file, for the commits that are shown. */
function FileDiff({ projectId, what, file }: { projectId: string; what: GitToPull; file: string }) {
  const { baseHash, hash } = what;
  const [diff, setDiff] = useState<GitDiff | null>(null);
  useEffect(() => {
    let isCurrent = true;
    setDiff(null);
    bridge.invoke("gitPullDiff", projectId, baseHash, hash, file).then((read) => {
      if (isCurrent) setDiff(read);
    }, showError);
    return () => {
      isCurrent = false;
    };
  }, [projectId, baseHash, hash, file]);
  const files = useMemo(() => parsePatch(diff?.text ?? ""), [diff]);
  return (
    <section className="pull__diff" aria-label={file}>
      {diff && <Missing diff={diff} />}
      {files.map(({ path, state, binary, hunks }) => (
        <div key={`${state} ${path}`}>
          {binary && <p className="patch__title">{t().changes.binary}</p>}
          {numbered(hunks).map(({ key, line }) => (
            <HunkView key={key} hunk={line} language={languageOf(path)} columns={1} />
          ))}
        </div>
      ))}
    </section>
  );
}

interface Props {
  projectId: string;
  what: GitToPull;
  /** The commits that were shown before something has changed. */
  seen: ReadonlySet<string> | null;
}

/** The commits and files that a pull request would have. */
export function PullContent({ projectId, what, seen }: Props) {
  const words = t().gitPanel;
  const { commits, total, unsent, files } = what;
  const [file, setFile] = useState<string>();
  const chosen = files.find(({ path }) => path === file)?.path;
  return (
    <div className="pull__part">
      <h3 className="git-note">{total > 0 ? words.pullCommits(total) : words.pullNone}</h3>
      {unsent > 0 && <p className="git-note">{words.pullUnsent(unsent)}</p>}
      {commits.length > 0 && (
        <ul className="commit-list pull__commits">
          {commits.map((commit) => (
            <li key={commit.hash}>
              {seen && !seen.has(commit.hash) && <span className="git-ref git-ref--tag">{words.pullNew}</span>}
              <CommitText commit={commit} isLocal={commit.isLocal} />
            </li>
          ))}
        </ul>
      )}
      {total > commits.length && <p className="git-note">{words.andMore(total - commits.length)}</p>}
      <h3 className="git-note">{words.pullFiles(files.length)}</h3>
      <div className="pull__files">
        <ChangeTree projectId={projectId} commit={null} changes={files} chosen={chosen} onChoose={setFile} />
      </div>
      {chosen ? (
        <FileDiff projectId={projectId} what={what} file={chosen} />
      ) : (
        files.length > 0 && <p className="git-note">{words.pullPick}</p>
      )}
    </div>
  );
}
