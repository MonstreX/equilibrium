import { aboutAgent } from "@shared/agents";
import { t } from "@shared/texts";
import { chatOf } from "../chat/last-shown";
import { Loader } from "../components/Loader";
import { Icon } from "../icons/Icon";
import { useView } from "../state";
import { stopWriting, useIsWriting, writeMessage } from "./agent-message";

interface Props {
  projectId: string;
  /** The message is for the last commit, which is amended. */
  amends: boolean;
  /** Why there is nothing to describe now. */
  reason?: string;
}

/** Has the agent of the chat used last write the message of the commit. Never by itself, as it costs of the limits. */
export function MessageButton({ projectId, amends, reason }: Props) {
  const words = t().gitPanel;
  const chat = useView(({ app }) => app && chatOf(app, projectId));
  const isWriting = useIsWriting(projectId);
  if (isWriting)
    return (
      <button
        type="button"
        className="icon-button commit-box__agent"
        aria-label={words.agentStop}
        title={words.agentStop}
        onClick={() => stopWriting(projectId)}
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
      aria-label={words.agentWrites}
      title={why ?? words.agentHint(agent?.name ?? "")}
      disabled={why !== undefined}
      onClick={() => chat && void writeMessage(projectId, chat.id, amends)}
    >
      <Icon name="spark" />
    </button>
  );
}
