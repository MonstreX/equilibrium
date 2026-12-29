import { t } from "@shared/texts";
import { useShallow } from "zustand/react/shallow";
import { Icon } from "../icons/Icon";
import { projectSign, type Sign } from "../project-sign";
import { useView } from "../state";
import { useFinished } from "../status/finished";

/** The sign alone, in a line of text. */
export function SignMark({ state }: { state: Sign["state"] }) {
  return (
    <span className={`project-sign project-sign--inline project-sign--${state}`}>
      {state === "paused" && <Icon name="pause" />}
    </span>
  );
}

/** At the corner of the icon of a project: whether its agents work, wait, have answered or rest. */
export function ProjectSign({ projectId }: { projectId: string }) {
  const finished = useFinished(({ tabs }) => tabs);
  const sign = useView(useShallow((view) => projectSign(view, finished, projectId)));
  if (!sign) return null;
  const text = t().project.signs[sign.state](sign.count);
  return (
    <span className={`project-sign project-sign--${sign.state}`} role="img" aria-label={text} title={text}>
      {sign.state === "paused" && <Icon name="pause" />}
    </span>
  );
}
