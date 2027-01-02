import type { GitCommitDetails } from "@shared/git";
import { t } from "@shared/texts";
import type { Project } from "@shared/types";
import { type PointerEvent, type ReactNode, useEffect, useState } from "react";
import { IconButton } from "../components/IconButton";
import { Menu } from "../components/Menu";
import { Icon } from "../icons/Icon";
import { bridge, copyText, send, showError } from "../state";
import { wholeWhen } from "../when";
import { ChangeTree } from "./ChangeTree";
import { useFiles } from "./store";

const LEAST = 120;

/** The upper edge: dragging it changes the height. */
function Edge() {
  const move = ({ currentTarget: edge, pointerId, clientY }: PointerEvent<HTMLElement>) => {
    const own = edge.parentElement?.getBoundingClientRect();
    const all = edge.parentElement?.parentElement?.getBoundingClientRect();
    if (!own || !all || !edge.hasPointerCapture(pointerId)) return;
    const height = Math.min(all.height - LEAST, Math.max(LEAST, own.bottom - clientY));
    useFiles.setState({ detailsHeight: Math.round(height) });
  };
  return (
    <div
      className="commit-details__edge"
      onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
      onPointerMove={move}
    />
  );
}

interface Props {
  project: Project;
  hash: string;
  /** What can be done with the commit. */
  items: ReactNode;
  onClose(): void;
}

/** The chosen commit with its whole message and its files. */
export function CommitDetails({ project, hash, items, onClose }: Props) {
  const words = t().gitPanel;
  const height = useFiles((view) => view.detailsHeight);
  const [details, setDetails] = useState<GitCommitDetails | null>(null);
  useEffect(() => {
    let isCurrent = true;
    bridge.invoke("gitCommitDetails", project.id, hash).then((read) => {
      if (isCurrent) setDetails(read);
    }, showError);
    return () => {
      isCurrent = false;
    };
  }, [project.id, hash]);
  if (!details) return null;
  const { message, author, mail, date, files } = details;
  const [subject, ...body] = message.split("\n");
  return (
    <section className="commit-details" aria-label={words.details} style={{ blockSize: height ?? undefined }}>
      <Edge />
      <header className="commit-details__head">
        <button
          type="button"
          className="commit-details__hash"
          title={`${hash}\n${words.copyHash}`}
          onClick={() => copyText(hash)}
        >
          {hash.slice(0, 8)}
        </button>
        <span className="commit-details__author" title={mail}>
          {author}, {wholeWhen(date)}
        </span>
        <Menu label={words.commitActions} icon={<Icon name="more" />}>
          {items}
        </Menu>
        <IconButton icon="close" label={t().words.close} onClick={onClose} />
      </header>
      <div className="commit-details__content">
        <p className="commit-details__subject">{subject}</p>
        {body.length > 0 && <p className="commit-details__body">{body.join("\n").trim()}</p>}
        <div className="changes__bar">
          <h3 className="changes__count">{t().changes.count(files.length)}</h3>
          <button type="button" className="button" onClick={() => send("openDiff", project.id, hash)}>
            {t().changes.showAll}
          </button>
        </div>
        <ChangeTree key={hash} projectId={project.id} commit={hash} changes={files} />
      </div>
    </section>
  );
}
