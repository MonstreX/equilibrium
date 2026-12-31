import { aboutAgent } from "@shared/agents";
import type { SavedSession } from "@shared/api";
import type { SessionView } from "@shared/session-choice";
import { t } from "@shared/texts";
import type { Way } from "../choices";
import { Icon, type IconName } from "../icons/Icon";
import { actionOf } from "./ContinueAs";

interface Action {
  icon: IconName;
  text: string;
  hint: string;
  /** What a double click and `Enter` do. */
  isUsual: boolean;
  /** Missing: as the way says. */
  view?: SessionView;
}

/** What a click in the row of a conversation can do. */
export function actionsOf(one: SavedSession, way: Way, isInPlace: boolean): Action[] {
  const { tab, worker, view: usual, isUsual } = way;
  const agent = aboutAgent(worker.provider);
  const who = [agent.name, worker.account?.name].filter(Boolean).join(", ");
  const isHandedOver = worker.provider !== one.provider;
  // One that is open stays what it is: the menu of its tab changes that.
  if (tab || isHandedOver || isInPlace) {
    const text = actionOf(one, way);
    const hint = tab && isUsual ? tab.title : who;
    return [{ icon: isHandedOver ? "forward" : usual, text, hint: `${text} · ${hint}`, isUsual: true }];
  }
  const views: SessionView[] = agent.resumesInTerminal ? ["chat", "terminal"] : ["chat"];
  return views.map((view) => ({
    icon: view,
    text: t().session.views[view],
    hint: `${t().past.goOnIn[view]} · ${who}`,
    isUsual: view === usual,
    view,
  }));
}

interface Props {
  one: SavedSession;
  name: string;
  way: Way;
  /** The conversation takes the place of the one in a chat. */
  isInPlace: boolean;
  onGoOn(view?: SessionView): void;
}

/** The buttons in the row of a conversation. That of an open one can always be seen: it also tells that it is open. */
export function ConversationWays({ one, name, way, isInPlace, onGoOn }: Props) {
  const isOpen = way.tab !== undefined && way.isUsual;
  return (
    <span className={`conversation__ways${isOpen ? " conversation__ways--open" : ""}`}>
      {actionsOf(one, way, isInPlace).map(({ icon, text, hint, isUsual, view }) => (
        <button
          key={icon}
          type="button"
          className={`conversation__way${isUsual ? " conversation__way--usual" : ""}`}
          aria-label={t().past.inRow(text, name)}
          title={hint}
          onClick={() => onGoOn(view)}
        >
          <Icon name={icon} />
          {text}
        </button>
      ))}
    </span>
  );
}
