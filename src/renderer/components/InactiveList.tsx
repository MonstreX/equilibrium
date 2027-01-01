import { sectionsOf } from "@shared/groups";
import { t } from "@shared/texts";
import { useState } from "react";
import { GroupIcon } from "../icons/GroupIcon";
import { Icon } from "../icons/Icon";
import { useView } from "../state";
import { Chevron } from "./Chevron";
import { InactiveProject } from "./InactiveProject";

/** The projects that are put aside, under all others and divided by the same groups. A project can be dropped here. */
export function InactiveList() {
  const app = useView((view) => view.app);
  const [open, setOpen] = useState(false);
  if (!app || app.projects.length === 0) return null;
  const inactive = app.projects.filter((project) => project.inactive);
  const parts = sectionsOf(inactive, app.groups).filter(({ projects }) => projects.length > 0);
  return (
    <section className="inactive" data-drop-target="" aria-label={t().project.inactiveList}>
      <button type="button" className="inactive__head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Chevron />
        <Icon name="archive" />
        <span className="inactive__title">{t().project.inactiveList}</span>
        <span className="group__count">{inactive.length}</span>
      </button>
      {open && (
        <div className="inactive__list">
          {parts.length === 0 && (
            <p className="inactive__empty" title={t().project.inactiveNone}>
              {t().project.inactiveNone}
            </p>
          )}
          {parts.map(({ group, projects }) => (
            <div key={group?.id ?? ""}>
              {app.groups.length > 0 && (
                <p className="inactive__group">
                  {group && <GroupIcon {...group} />}
                  <span className="inactive__group-name" title={group?.name}>
                    {group?.name ?? t().group.without}
                  </span>
                </p>
              )}
              <ul>
                {projects.map((project) => (
                  <InactiveProject key={project.id} project={project} />
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
