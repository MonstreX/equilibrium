import { isOpenIn } from "@shared/accounts";
import { aboutAgent } from "@shared/agents";
import type { SavedSession, TextMatch } from "@shared/api";
import { perLanguage, t } from "@shared/texts";
import { useRef } from "react";
import { Icon } from "../icons/Icon";
import { splitPath } from "../paths";
import { openSession } from "../sessions";
import { showError } from "../state";
import { piecesOf } from "../texts";
import { ConversationItems, type ItemsProps } from "./ConversationItems";
import { IconButton } from "./IconButton";
import { Menu } from "./Menu";
import { ProviderIcon } from "./ProviderIcon";

const dayAndTime = perLanguage(
  (language) => new Intl.DateTimeFormat(language, { dateStyle: "medium", timeStyle: "short" }),
);

function Place({ project, folder }: { project: Props["project"]; folder: string }) {
  if (project) return <span className="conversation__place">{project.name}</span>;
  if (!folder) return <span className="conversation__place">{t().past.noPlace}</span>;
  const [start, end] = splitPath(folder);
  return (
    <span className="project__path">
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

type Props = ItemsProps & Omit<QuoteProps, "one"> & { isGone: boolean };

/** The agent, where it was held, and what is to be known before a click. */
function Note({ app, project, one, isGone }: Pick<Props, "app" | "project" | "one" | "isGone">) {
  const { provider, sessionId, folder, branch } = one;
  return (
    <span className="conversation__note">
      <ProviderIcon provider={provider} />
      <Place project={project} folder={folder} />
      {branch && <span className="conversation__place">{branch}</span>}
      {app.tabs.some((tab) => isOpenIn(tab, sessionId)) && <span className="conversation__open">{t().past.open}</span>}
      {isGone && <span className="conversation__gone">{t().past.gone}</span>}
    </span>
  );
}

/** A saved conversation: a click goes on with it, the magnifier shows it. */
export function ConversationRow(props: Props) {
  const { app, project, one, isGone, match, query, from, accountId, onLook, onDone } = props;
  const menu = useRef<HTMLDivElement>(null);
  const name = one.title || t().agents.untitled;
  return (
    <li className="conversation">
      <button
        type="button"
        className="menu__item"
        onClick={() => {
          openSession(one, { from, accountId }).catch(showError);
          onDone();
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          menu.current?.showPopover({ source: event.currentTarget });
        }}
      >
        <span className="conversation__names">
          {name}
          <Note {...{ app, project, one, isGone }} />
          <Quote {...{ one, match, query }} />
        </span>
        <span className="conversation__date">{one.updatedAt > 0 && dayAndTime().format(one.updatedAt)}</span>
      </button>
      <IconButton icon="search" label={t().past.lookAt(name)} title={t().past.look} onClick={onLook} />
      <Menu label={t().past.actions(name)} icon={<Icon name="more" />} listRef={menu}>
        <ConversationItems {...props} />
      </Menu>
    </li>
  );
}
