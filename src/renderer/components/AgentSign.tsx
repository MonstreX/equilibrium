import type { Tab } from "@shared/types";
import { useSettings } from "../state";
import { ProviderIcon } from "./ProviderIcon";
import { useAgentOfTab } from "./UsageView";

/** At the other upper corner of the icon of a project: the agent of its active tab, as long as no bars name it below. */
export function AgentSign({ tab }: { tab: Tab }) {
  const provider = useAgentOfTab(tab);
  const { usageInProjects } = useSettings();
  if (!provider || usageInProjects) return null;
  return (
    <span className="agent-sign">
      <ProviderIcon provider={provider} />
    </span>
  );
}
