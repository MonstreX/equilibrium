import type { Project } from "@shared/types";

/** The project's own picture, or its first letter on a coloured square. */
export function ProjectIcon({ project }: { project: Pick<Project, "name" | "color" | "icon"> }) {
  // The browser would drag the picture itself instead of the project.
  if (project.icon) return <img className="project-icon" src={project.icon} alt="" draggable={false} />;
  return (
    <svg className="project-icon" viewBox="0 0 24 24" aria-hidden="true">
      <rect width="24" height="24" rx="5" fill={project.color} />
      <text className="project-icon__letter" x="12" y="17" textAnchor="middle">
        {[...project.name][0]?.toUpperCase()}
      </text>
    </svg>
  );
}
