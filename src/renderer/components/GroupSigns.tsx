import { t } from "@shared/texts";
import type { Project } from "@shared/types";
import { type GroupSign, groupSigns } from "../project-sign";
import { useView } from "../state";
import { goToOneOf } from "../status/agents";
import { useFinished } from "../status/finished";
import { SignMark } from "./ProjectSign";

function useSigns(projects: Project[]): GroupSign[] {
  const app = useView((view) => view.app);
  const tabStates = useView((view) => view.tabStates);
  const finished = useFinished(({ tabs }) => tabs);
  return groupSigns({ app, tabStates }, finished, projects);
}

/** The number says something only if there are several. */
const countOf = ({ state, tabs }: GroupSign) => state !== "paused" && tabs.length > 1 && tabs.length;

const wordsOf = ({ state, tabs }: GroupSign) => t().project.signs[state](tabs.length);

/** In the row of a folded group: what the agents of all its projects do. A click leads to them, one after the other. */
export function GroupSigns({ projects }: { projects: Project[] }) {
  return useSigns(projects).map((sign) =>
    sign.state === "paused" ? (
      <span key={sign.state} className="group__sign" role="img" aria-label={wordsOf(sign)}>
        <SignMark state={sign.state} />
      </span>
    ) : (
      <button
        key={sign.state}
        type="button"
        className="group__sign"
        aria-label={`${wordsOf(sign)}\n${sign.names.join("\n")}`}
        onClick={() => goToOneOf(sign.tabs)}
      >
        <SignMark state={sign.state} />
        {countOf(sign)}
      </button>
    ),
  );
}

/** The same for one project, only to look at. */
export function ProjectSigns({ project }: { project: Project }) {
  return useSigns([project]).map((sign) => (
    <span key={sign.state} className="group__sign" role="img" aria-label={wordsOf(sign)}>
      <SignMark state={sign.state} />
      {countOf(sign)}
    </span>
  ));
}
