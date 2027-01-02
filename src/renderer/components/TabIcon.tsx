import { agentOf } from "@shared/accounts";
import { t } from "@shared/texts";
import type { Tab, TabState } from "@shared/types";
import { FileIcon } from "../icons/FileIcon";
import { ProviderIcon } from "./ProviderIcon";

/** States the user has to act on; they take the place of the icon. */
const URGENT: Partial<Record<TabState, string>> = { attention: "?", error: "!" };

/** The state in words. Tabs without a program say what they are instead. */
export const tabText = ({ kind }: Tab, state: TabState): string =>
  kind === "terminal" || kind === "chat" ? t().tabs.states[state] : t().tabs[kind];

const PROMPT = "M4 6l6 6-6 6M13 18h7";
const SIGNS: Partial<Record<Tab["kind"], string>> = {
  file: "M6 3h8l5 5v13H6zM14 3v5h5M9 13h7M9 17h7",
  diff: "M12 4v9M7.5 8.5h9M7.5 19h9",
  page: "M4 5h16v14H4zM4 9h16M8 16v-3M12 16v-4.500M16 16v-2",
  browser: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M3 12h18M12 3c-5 5-5 13 0 18M12 3c5 5 5 13 0 18",
};

/** What runs in a tab, or what it urgently needs. The icon breathes while something works. */
export function TabIcon({ tab, state }: { tab: Tab; state: TabState }) {
  const urgent = URGENT[state];
  const agent = agentOf(tab);
  const sign = (
    <svg className="provider-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={SIGNS[tab.kind] ?? PROMPT} />
    </svg>
  );
  return (
    <span className={`tab-icon tab-icon--${state}`} role="img" aria-label={tabText(tab, state)}>
      {urgent}
      {!urgent && agent && <ProviderIcon provider={agent} />}
      {!urgent && !agent && (tab.kind === "file" ? <FileIcon name={tab.path} without={sign} /> : sign)}
    </span>
  );
}
