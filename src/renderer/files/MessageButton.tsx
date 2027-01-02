import { aboutAgent } from "@shared/agents";
import type { Described } from "@shared/git";
import { t } from "@shared/texts";
import { chatOf } from "../chat/last-shown";
import { Loader } from "../components/Loader";
import { Icon } from "../icons/Icon";
import { useView } from "../state";
import { haveWritten, stopWriting, useIsWriting } from "./agent-message";

interface Props {
  projectId: string;
  /** What is written for, see `haveWritten`. */
  place: string;
  label: string;
  what: Described;
  /** Why there is nothing to describe now. */
  reason?: string;
  put(text: string): void;
}

/** Has the agent of the chat used last write a text about changes. Never by itself, as it costs of the limits. */
export function MessageButton({ projectId, place, label, what, reason, put }: Props) {
  const words = t().gitPanel;
  const chat = useView(({ app }) => app && chatOf(app, projectId));
  const isWriting = useIsWriting(place);
  if (isWriting)
    return (
      <button
        type="button"
        className="icon-button commit-box__agent"
        aria-label={words.agentStop}
        title={words.agentStop}
        onClick={() => stopWriting(place)}
      >
        <Loader />
      </button>
    );
  const agent = chat && aboutAgent(chat.provider);
  const cannot = agent?.sideCommands.length === 0 ? words.agentCannot(agent.name) : undefined;
  const why = agent ? (cannot ?? reason) : words.agentMissing;
  return (
    <button
      type="button"
      className="icon-button commit-box__agent"
      aria-label={label}
      title={why ?? words.agentHint(agent?.name ?? "")}
      disabled={why !== undefined}
      onClick={() => chat && void haveWritten(place, chat.id, what, put)}
    >
      <Icon name="spark" />
    </button>
  );
}
