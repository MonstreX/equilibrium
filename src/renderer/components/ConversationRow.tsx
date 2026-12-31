import { aboutAgent } from "@shared/agents";
import type { SavedSession, TextMatch } from "@shared/api";
import type { SessionView } from "@shared/session-choice";
import { t } from "@shared/texts";
import { useRef } from "react";
import type { Way } from "../choices";
import { Icon } from "../icons/Icon";
import { splitPath } from "../paths";
import { piecesOf } from "../texts";
import { shortWhen, wholeWhen } from "../when";
import { ConversationItems, type ItemsProps } from "./ConversationItems";
import { ConversationWays } from "./ConversationWays";
import { IconButton } from "./IconButton";
import { Menu } from "./Menu";
import { ProjectIcon } from "./ProjectIcon";
import { ProviderIcon } from "./ProviderIcon";

/** The folder is told also of a project: the conversation may have been held deeper in it. */
function Place({ folder }: { folder: string }) {
  if (!folder) return <span className="conversation__place">{t().past.noPlace}</span>;
  const [start, end] = splitPath(folder);
  return (
    <span className="project__path" title={folder}>
      <span className="project__path-start">{start}</span>
      <span className="project__path-end">{end}</span>
    </span>
  );
}

interface QuoteProps {
  one: SavedSession;
  /** Where the words were said, if they were. */
  match: TextMatch | undefined;
  query: string;
}

function Quote({ one, match, query }: QuoteProps) {
  if (!match) return null;
  const { quote, count, isMine } = match;
  const { mine, count: messages } = t().past.texts;
  return (
    <span className="conversation__quote">
      {`${isMine ? mine : aboutAgent(one.provider).name}: `}
      {piecesOf(quote, query).map(({ from, text, isFound }) => (isFound ? <mark key={from}>{text}</mark> : text))}
      {count > 1 && <span className="conversation__count">{messages(count)}</span>}
    </span>
  );
}

interface Props extends ItemsProps, Omit<QuoteProps, "one"> {
  isGone: boolean;
  isChosen: boolean;
  /** How it goes on without another choice. */
  way: Way;
  /** It takes the place of the one in a chat. */
  isInPlace: boolean;
  onChoose(): void;
  /** In the given view, or as the way says. */
  onGoOn(view?: SessionView): void;
}

/** Where and when it was held, and what is to be known before a click. */
function Note({ project, one, isGone }: Pick<Props, "project" | "one" | "isGone">) {
  const { folder, branch, updatedAt } = one;
  return (
    <span className="conversation__note">
      {project && (
        <span className="conversation__project">
          <ProjectIcon project={project} />
          <span className="conversation__place">{project.name}</span>
        </span>
      )}
      <Place folder={folder || (project?.path ?? "")} />
      {branch && (
        <span className="conversation__branch" title={t().files.branchIs(branch)}>
          <Icon name="branch" />
          <span className="conversation__place">{branch}</span>
        </span>
      )}
      {isGone && <span className="conversation__gone">{t().past.gone}</span>}
      {updatedAt > 0 && (
        <time className="conversation__date" dateTime={new Date(updatedAt).toISOString()} title={wholeWhen(updatedAt)}>
          {shortWhen(updatedAt, Date.now())}
        </time>
      )}
    </span>
  );
}

/**
 * A saved conversation. Its buttons go on with it at once; a click beside them chooses it, `Enter` or a double click goes
 * on with it as it was used last, the magnifier shows it.
 */
export function ConversationRow(props: Props) {
  const { project, one, isGone, match, query, isChosen, way, isInPlace, onChoose, onGoOn, onLook } = props;
  const menu = useRef<HTMLDivElement>(null);
  const name = one.title || t().agents.untitled;
  return (
    <li className="conversation">
      <button
        type="button"
        className="menu__item"
        aria-pressed={isChosen}
        onClick={onChoose}
        onDoubleClick={() => onGoOn()}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          // Not the button under the list: this may be another conversation than the chosen one.
          event.preventDefault();
          onGoOn();
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          menu.current?.showPopover({ source: event.currentTarget });
        }}
      >
        {/* Its name begins with the title, also for who hears it; the sign of the agent is moved before it. */}
        <span className="conversation__name" title={name}>
          {name}
        </span>
        <ProviderIcon provider={one.provider} />
        <Note {...{ project, one, isGone }} />
        <Quote {...{ one, match, query }} />
      </button>
      <div className="conversation__actions">
        <ConversationWays {...{ one, name, way, isInPlace, onGoOn }} />
        <IconButton icon="search" label={t().past.lookAt(name)} title={t().past.look} onClick={onLook} />
        <Menu label={t().past.actions(name)} icon={<Icon name="more" />} listRef={menu}>
          <ConversationItems {...props} />
        </Menu>
      </div>
    </li>
  );
}
