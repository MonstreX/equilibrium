import { accountOfTab } from "@shared/accounts";
import { aboutAgent, agentsOn } from "@shared/agents";
import { isQueued } from "@shared/chat";
import { dataUrlOf } from "@shared/pictures";
import { isTaskStep } from "@shared/tasks";
import { t } from "@shared/texts";
import type { ChatItem, ChatTab, Project } from "@shared/types";
import { memo, type ReactNode, type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { switchChat, whatItGets } from "../accounts";
import { useStates } from "../agent-checks";
import { canWork, keyOfWorker, type Worker, workersOf } from "../choices";
import { Chevron } from "../components/Chevron";
import { ProviderIcon } from "../components/ProviderIcon";
import { UsageView } from "../components/UsageView";
import { Icon } from "../icons/Icon";
import { resetTime } from "../limits";
import { showError, useLanguage, useSettings, useView } from "../state";
import { Answers, PermissionCard, QuestionCard } from "./Asks";
import { type Busy, workedOn } from "./busy";
import { Earlier, type LoadEarlier } from "./Earlier";
import { useFold } from "./folding";
import { GoOn } from "./GoOn";
import { groupRuns, isRun, isStoppedByLimit, type Shown } from "./groups";
import { CopyButton, Markdown } from "./Markdown";
import { Picture, PictureOwner } from "./PictureViews";
import { withKeys } from "./pictures";
import { Queued } from "./Queued";
import { KeepEnd } from "./seen";
import { copySelected } from "./selection";
import { ToolCard } from "./ToolCard";
import { ToolGroup } from "./ToolGroup";
import { DayLine, daysOf, Said } from "./time";
import { groupTools, type ToolItem } from "./tools";
import { Working, WorkingHere } from "./Working";
import { useWorkLines } from "./WorkLine";

/** Closer to the end than this counts as reading the newest lines. */
const NEAR_END = 60;

/** An open chat: its questions can be answered. */
export interface Live {
  tab: ChatTab;
  project: Project;
}

interface FeedProps {
  /** What is scrolled. */
  list: RefObject<HTMLDivElement | null>;
  items: ChatItem[];
  /** The agent has not ended its turn. */
  works?: boolean;
  busy?: Busy;
  /** The folder the agent works in: paths inside it are shown without it. */
  folder: string;
  /** Without it the conversation can only be read. */
  live?: Live;
  /** Set if something is before the items. */
  loadEarlier?: LoadEarlier;
  /** Stands there as long as nothing has been said. */
  empty: ReactNode;
  /** A line stands between two days. */
  dated?: boolean;
}

/** The panels under the conversation grow and shrink; who reads its end stays there. */
function useEndInView(list: FeedProps["list"]): void {
  useEffect(() => {
    const element = list.current;
    if (!element) return;
    let height = element.clientHeight;
    const observer = new ResizeObserver(() => {
      // Where the user was just before. The last event about scrolling may be older than what has been added since.
      const { scrollHeight, scrollTop } = element;
      if (scrollHeight - scrollTop - height < NEAR_END) element.scrollTop = scrollHeight;
      height = element.clientHeight;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [list]);
}

/** Whether the user reads the end, and the way there. */
function useEnd(list: FeedProps["list"]) {
  const seen = useRef({ atEnd: true, top: 0 });
  return useMemo(() => {
    const note = () => {
      const { scrollHeight = 0, scrollTop = 0, clientHeight = 0 } = list.current ?? {};
      seen.current = { atEnd: scrollHeight - scrollTop - clientHeight < NEAR_END, top: scrollTop };
    };
    const stay = () => {
      const element = list.current;
      if (!element || !seen.current.atEnd) return;
      // The user has just moved away, and the event that tells of it is still to come.
      if (element.scrollTop < seen.current.top - 1) note();
      if (!seen.current.atEnd) return;
      element.scrollTo({ top: element.scrollHeight });
      seen.current.top = element.scrollTop;
    };
    return { note, stay };
  }, [list]);
}

/** Everything that was said and done in a conversation. */
export function Feed(props: FeedProps) {
  const { list, items: all, works = false, busy = null, folder, live, loadEarlier, empty, dated } = props;
  const { followAnswer, chatWaiting, thoughts } = useSettings();
  // The messages that wait stand at the field otherwise, see `Waiting`.
  const items = useMemo(
    () => all.filter((item) => (chatWaiting === "feed" || !isQueued(item)) && (thoughts || item.type !== "thinking")),
    [all, chatWaiting, thoughts],
  );
  const end = useEnd(list);
  const keepEnd = useCallback(() => {
    if (followAnswer) end.stay();
  }, [end, followAnswer]);
  useEndInView(list);
  const { shown, nested } = useMemo(() => {
    const { top, nested } = groupTools(items.filter((item) => !isTaskStep(item)));
    return { shown: groupRuns(top, works), nested };
  }, [items, works]);
  const days = useMemo(() => (dated ? daysOf(shown) : new Map<string, number>()), [dated, shown]);
  const lines = useWorkLines(shown, works, busy);
  /** Has been shown at its end. */
  const begun = useRef(false);
  const said = items.findLast(({ type }) => type === "user")?.id;
  const saidBefore = useRef(said);
  // Also when actions have been folded.
  useLayoutEffect(() => {
    if (shown.length === 0) return;
    // A message that waits for its turn stays the last one, but it is new only once.
    const follows = followAnswer || said !== saidBefore.current || !begun.current;
    saidBefore.current = said;
    if (follows) end.stay();
    begun.current = true;
  }, [end, shown, followAnswer, said]);
  const current = lines.isWanted ? undefined : workedOn(busy, shown);
  const show = (item: ChatItem, onOpen?: () => void) => (
    <Item
      {...{ item, folder, live, onOpen }}
      key={item.id}
      nested={nested.has(item.id) ? nested : undefined}
      busy={item.id === current ? busy : null}
    />
  );
  const parts = (one: Shown) => {
    const day = days.get(one.id);
    // A message shows the sign itself.
    const isHere = one.id === current && (isRun(one) || one.type !== "user");
    return [
      day !== undefined && <DayLine key={`day ${one.id}`} at={day} />,
      isRun(one) ? !lines.isHidden(one.id) && <ToolGroup key={`run ${one.id}`} run={one} show={show} /> : show(one),
      isHere && <WorkingHere key="working" />,
      lines.below(one.id),
    ].filter(Boolean);
  };
  return (
    <div
      className="chat__items"
      ref={list}
      role="log"
      // Without a text field beside it, the keys have to reach it: a click into it gives it the focus.
      tabIndex={live ? undefined : 0}
      aria-label={t().chat.conversation}
      onMouseDown={copySelected}
      // A picture that has come makes the conversation longer; who reads its end stays there.
      onLoadCapture={keepEnd}
      onScroll={end.note}
    >
      {loadEarlier && <Earlier load={loadEarlier} list={list} />}
      {all.length === 0 && !loadEarlier && <div className="chat__empty">{empty}</div>}
      <KeepEnd value={keepEnd}>
        {shown.flatMap(parts)}
        {lines.now}
      </KeepEnd>
      {live && !works && isStoppedByLimit(items) && <GoOn tab={live.tab} />}
    </div>
  );
}

interface ItemProps {
  item: ChatItem;
  /** Actions of subtasks, if the item is one. */
  nested?: Map<string, ToolItem[]>;
  folder: string;
  live?: Live;
  /** Set for the message the agent has not begun to answer yet. */
  busy: Busy;
  onOpen?(): void;
}

const Item = memo(function Item({ item, nested, folder, live, busy, onOpen }: ItemProps) {
  useLanguage();
  switch (item.type) {
    case "user":
      return <UserMessage item={item} busy={busy} tab={live?.tab} />;
    case "text":
      return (
        <article className="answer">
          <PictureOwner value={item.id}>
            <Markdown text={item.text} growing={item.streaming} />
          </PictureOwner>
          {!item.streaming && <Signs item={item} />}
        </article>
      );
    case "thinking":
      return (
        <Thinking onOpen={onOpen}>
          <Markdown text={item.text} growing={item.streaming} />
        </Thinking>
      );
    case "tool":
      return <ToolCard item={item} folder={folder} nested={nested} onOpen={onOpen} />;
    case "agent": {
      const who = [aboutAgent(item.provider).name, item.account].filter(Boolean).join(", ");
      return (
        <p className="remark remark--account">
          <ProviderIcon provider={item.provider} />
          {t().chat.agentChanged(who)}
        </p>
      );
    }
    case "account":
      return (
        <p className="remark remark--account">
          <Icon name="account" />
          {t().chat.accountChanged(item.from, item.to, resetTime(item.at, Date.now()))}
        </p>
      );
    case "notice":
      return <p className={`remark remark--${item.level}`}>{item.text}</p>;
    default:
      return <Ask item={item} live={live} />;
  }
});

/** Below a message, the user's or the agent's. */
const Signs = ({ item: { text, at } }: { item: Extract<ChatItem, { type: "user" | "text" }> }) => (
  <div className="signs">
    <Said at={at} />
    {/* A message can be only pictures. */}
    {text.trim() && <CopyButton text={text} />}
  </div>
);

/** What waits for the user, or has waited: in a saved conversation nobody can answer any more. */
function Ask({ item, live }: { item: Extract<ChatItem, { type: "permission" | "question" | "limit" }>; live?: Live }) {
  if (item.type === "question" && item.answers) return <Answers questions={item.questions} answers={item.answers} />;
  if (!live) return item.type === "limit" ? <p className="remark">{limitText(item.resetsAt)}</p> : null;
  const { tab, project } = live;
  if (item.type === "question") return <QuestionCard tabId={tab.id} item={item} />;
  if (item.type === "limit") return <LimitCard resetsAt={item.resetsAt} project={project} tab={tab} />;
  return <PermissionCard tabId={tab.id} item={item} projectPath={project.path} />;
}

function Thinking({ onOpen, children }: { onOpen?(): void; children: ReactNode }) {
  const { open, onToggle } = useFold(useSettings().showThoughts, onOpen);
  return (
    <details className="thinking" open={open} onToggle={onToggle}>
      <summary className="thinking__line">
        <Chevron />
        {t().chat.thinking}
      </summary>
      {children}
    </details>
  );
}

interface UserMessageProps {
  item: Extract<ChatItem, { type: "user" }>;
  busy: Busy;
  tab?: ChatTab;
}

function UserMessage({ item, busy, tab }: UserMessageProps) {
  return (
    <article className={`question${item.queued ? " question--queued" : ""}`} aria-label={t().chat.yourMessage}>
      {busy && <Working busy={busy} />}
      {withKeys(item.images ?? []).map(({ key, image }) => (
        <Picture key={key} src={dataUrlOf(image)} name={t().chat.attachment} look="attached" />
      ))}
      <p className="question__text">{item.text}</p>
      {item.queued && <Queued item={item} tab={tab} />}
      {item.handed && (
        <details className="question__handed">
          <summary>{t().chat.handed}</summary>
          <p className="question__text">{item.handed}</p>
        </details>
      )}
      <Signs item={item} />
    </article>
  );
}

const limitText = (resetsAt: number | null) =>
  resetsAt ? t().chat.limitUntil(resetTime(resetsAt, Date.now())) : t().chat.limitReached;

/** One click lets an account that still has a limit go on, or another agent. */
function LimitCard({ resetsAt, project, tab }: Live & { resetsAt: number | null }) {
  const app = useView((view) => view.app);
  const { provider } = tab;
  // The other accounts of the agent first: under them nothing of the conversation is lost.
  const agents = app ? [...new Set([provider, ...agentsOn(app.settings)])] : [];
  const all = app ? agents.flatMap((agent) => workersOf(app, project, agent)) : [];
  const checkOf = useStates(project, all);
  if (!app) return null;
  const current = keyOfWorker({ provider, account: accountOfTab(app, tab) });
  // Those that would only ask for a login are in the choice below the input field.
  const others = all
    .filter((worker) => keyOfWorker(worker) !== current)
    .filter((worker) => (worker.provider === provider ? canWork(checkOf(worker)) : checkOf(worker)?.state === "ready"));
  const nameOf = ({ provider: agent, account }: Worker) =>
    agent === provider ? account?.name : [aboutAgent(agent).name, account?.name].filter(Boolean).join(", ");
  return (
    <section className="ask" aria-label={t().chat.limitReached}>
      <h3 className="ask__title">{limitText(resetsAt)}</h3>
      <div className="ask__buttons">
        {others.map((worker) => (
          <button
            key={keyOfWorker(worker)}
            type="button"
            className="button"
            title={whatItGets(tab, worker.provider) || undefined}
            onClick={() => switchChat(project, tab.id, worker).catch(showError)}
          >
            {t().chat.continueAs(nameOf(worker) ?? "")}
            {worker.account && <UsageView accountId={worker.account.id} look="line" />}
          </button>
        ))}
        {others.length === 0 && <span>{t().chat.noOtherAccounts}</span>}
      </div>
    </section>
  );
}
