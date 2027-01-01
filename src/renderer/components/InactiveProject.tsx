import { isHost } from "@shared/env";
import { isInBar } from "@shared/panes";
import { t } from "@shared/texts";
import type { Project } from "@shared/types";
import { envName } from "../accounts";
import { detailsOf, fitting } from "../inactive";
import { useIsAway } from "../machines";
import { send, useView } from "../state";
import { HoverPreview, useHover } from "./HoverPreview";
import { ProjectIcon } from "./ProjectIcon";
import { TabIcon } from "./TabIcon";

/** Which tabs the project has and what is in them, without opening them. */
function Preview({ project }: { project: Project }) {
  const all = useView((view) => view.app?.tabs) ?? [];
  const { shown, left, isDense } = fitting(all.filter((tab) => tab.projectId === project.id && isInBar(tab)));
  const { env, path } = project;
  const isAway = useIsAway(project.id);
  return (
    <>
      <p className="preview__path">{isHost(env) ? path : `${envName(env)}: ${path}`}</p>
      {shown.length === 0 && <p className="preview__none">{isAway ? t().servers.gone : t().project.preview.none}</p>}
      <ul className={isDense ? "preview__tabs preview__tabs--dense" : "preview__tabs"}>
        {shown.map((tab) => (
          <li key={tab.id} className="preview__tab">
            <TabIcon tab={tab} state="idle" />
            <div className="preview__about">
              <p className="preview__title">{tab.title}</p>
              {detailsOf(tab, { tabs: all, project }).map((line) => (
                <p key={line} className="preview__line">
                  {line}
                </p>
              ))}
            </div>
          </li>
        ))}
      </ul>
      {left > 0 && <p className="preview__more">{t().project.preview.more(left)}</p>}
    </>
  );
}

/** The only thing to do with an inactive project is to bring it back. */
export function InactiveProject({ project }: { project: Project }) {
  const { id, name } = project;
  const hover = useHover<HTMLButtonElement>();
  return (
    <li onPointerEnter={hover.show} onPointerLeave={hover.hide}>
      <button
        type="button"
        ref={hover.anchor}
        className="inactive__project"
        aria-label={t().project.bringBack(name)}
        aria-describedby={hover.seen ? hover.id : undefined}
        onFocus={hover.show}
        onBlur={hover.hide}
        onKeyDown={(event) => event.key === "Escape" && hover.hide()}
        onClick={() => send("setProjectInactive", id, false)}
      >
        <ProjectIcon project={project} />
        <span className="inactive__name">{name}</span>
        <span className="inactive__action" aria-hidden="true">
          {t().project.makeActive}
        </span>
      </button>
      <HoverPreview of={hover}>
        <Preview project={project} />
      </HoverPreview>
    </li>
  );
}
