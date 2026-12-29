import { headId, sectionsOf } from "@shared/groups";
import { t } from "@shared/texts";
import { dropProject, foldGroup, foldHead, sortGroups } from "../groups";
import { putAside } from "../inactive";
import { startSorting, startSortingParts } from "../sorting";
import { showError, useView } from "../state";
import { GroupPart } from "./GroupPart";
import { ProjectCard } from "./ProjectCard";

/** The groups with their projects, and under them the projects without a group. */
export function ProjectList() {
  const app = useView((view) => view.app);
  if (!app) return null;
  const { groups, activeProjectId } = app;
  const projects = app.projects.filter((project) => !project.inactive);
  const onDropOutside = (id: string) => {
    const project = projects.find((one) => one.id === id);
    if (project) putAside(project).catch(showError);
  };
  const cardsOf = (list: typeof projects) =>
    list.map((project) => <ProjectCard key={project.id} project={project} active={project.id === activeProjectId} />);
  return (
    <div
      className="sidebar__list"
      data-sort-scroll
      onPointerDown={(event) =>
        startSortingParts(event, { axis: "y", onSort: dropProject, onFold: foldHead, onDropOutside })
      }
    >
      {groups.length > 0 && (
        <ul onPointerDown={(event) => startSorting(event, { axis: "y", onSort: sortGroups })}>
          {sectionsOf(projects, groups).map(({ group, projects: own }) =>
            group ? (
              <GroupPart
                key={group.id}
                group={group}
                projects={own}
                active={own.some(({ id }) => id === activeProjectId)}
                onFold={(folded) => foldGroup(group.id, folded)}
              >
                {cardsOf(own)}
              </GroupPart>
            ) : null,
          )}
        </ul>
      )}
      {groups.length > 0 && (
        <p className="group__rest" data-head-id={headId()}>
          {t().group.without}
        </p>
      )}
      <ul>{cardsOf(sectionsOf(projects, groups).at(-1)?.projects ?? [])}</ul>
    </div>
  );
}
