import { aboutAgent, type ProviderId } from "@shared/agents";
import type { ReactNode } from "react";

/** Angles of the rays of Claude's sign. */
const RAYS = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330];
const SIGNS: Partial<Record<ProviderId, ReactNode>> = {
  claude: RAYS.map((angle) => <path key={angle} d="M12 9.5V2.5" transform={`rotate(${angle} 12 12)`} />),
  opencode: <path d="M5.5 3h13v18h-13zM9.5 8h5v8h-5z" />,
  codex: <path d="M12 2.5l8.2 4.75v9.5L12 21.5l-8.2-4.75v-9.5zM8.5 9l3 3-3 3M13 15h3" />,
};

/** Of an agent the user has added. */
const OTHER = <path d="M12 3l9 9-9 9-9-9zM9.5 12h5" />;

/** Tells at a glance which agent the numbers belong to. */
export function ProviderIcon({ provider }: { provider: ProviderId }) {
  return (
    <svg className={`provider-icon provider-icon--${provider.split(":")[0]}`} viewBox="0 0 24 24" role="img">
      <title>{aboutAgent(provider).longName}</title>
      {SIGNS[provider] ?? OTHER}
    </svg>
  );
}
