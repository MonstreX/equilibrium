import type { SavedSession } from "@shared/api";
import { ownProjects } from "@shared/machines";
import type { SessionView } from "@shared/session-choice";
import { LONGEST_QUERY } from "@shared/sessions";
import { t } from "@shared/texts";
import type { AppState, Project } from "@shared/types";
import { type KeyboardEvent, useMemo, useRef, useState } from "react";
import { folded } from "../chains";
import { type Chosen, chosenWay } from "../choices";
import { isRunning, sessionsOf, systemState, useListing } from "../listing";
import { showOpenTab } from "../past";
import { matches, openSession, useGoneFolders, type Wanted } from "../sessions";
import { closeSession, type PastConversations, showError } from "../state";
import { useTextMatches } from "../texts";
import { AgentFilter } from "./AgentSelect";
import { actionOf, ContinueAs } from "./ContinueAs";
import { askHandOver, canHandOver, RenameDialog } from "./ConversationItems";
import { ConversationRow } from "./ConversationRow";
import { ConversationSystems, MissingNote } from "./ConversationSystems";
import { ConversationViewer } from "./ConversationViewer";

/** More of them would only slow the window down; the search looks at all of them. */
const MAX_SHOWN = 200;

/** Copies in several folders have the same number. */
const keyOf = ({ env, provider, sessionId, place }: SavedSession) => `${env} ${provider} ${sessionId} ${place}`;

interface FiltersProps {
  app: AppState;
  wanted: Wanted;
  onChange(wanted: Wanted): void;
}

function Filters({ app, wanted, onChange }: FiltersProps) {
  return (
    <>
      <select
        className="field"
        aria-label={t().past.project}
        value={wanted.projectId ?? ""}
        onChange={(event) => onChange({ ...wanted, projectId: event.target.value || undefined })}
      >
        <option value="">{t().past.allProjects}</option>
        {ownProjects(app.projects).map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
      <AgentFilter value={wanted.provider} onChange={(provider) => onChange({ ...wanted, provider })} />
    </>
  );
}

interface Props extends PastConversations {
  app: AppState;
}

const projectIn = (app: AppState, { projectId }: SavedSession): Project | undefined =>
  app.projects.find(({ id }) => id === projectId);

/** The saved conversations that fit what the user looks for. */
function useFitting(app: AppState, wanted: Wanted, query: string, isArchive: boolean) {
  const { found, listing } = useListing(app, wanted);
  const { shown: all, olderOf } = useMemo(() => folded(app, sessionsOf(found)), [app, found]);
  // A look at the folders would start a system that is not running.
  const isGone = useGoneFolders(useMemo(() => all.filter(({ env }) => isRunning(found, env)), [all, found]));
  const inOne = useTextMatches(query, found.texts.turn);
  // Words of the older parts lead to the chat.
  const matchOf = (one: SavedSession) =>
    [one, ...olderOf(one).flatMap(({ listed }) => listed ?? [])].map(inOne).find((match) => match !== undefined);
  const isFitting = (one: SavedSession) =>
    one.isArchived === isArchive && (matches(one, query, projectIn(app, one)?.name) || matchOf(one) !== undefined);
  return { found, listing, isGone, matchOf, olderOf, shown: all.filter(isFitting) };
}

/**
 * What the user has chosen below the list. It stands there only for the current conversation, so it counts for no other one:
 * their buttons would do something else than can be seen.
 */
function useWays({ app, from, accountId }: Props, current: SavedSession | undefined) {
  const [chosen, setChosen] = useState<Chosen & { key?: string }>({});
  const wayOf = (one: SavedSession) => {
    const isChosen = one === current && chosen.key === keyOf(one);
    return chosenWay(app, one, projectIn(app, one), { from, accountId }, isChosen ? chosen : {});
  };
  const goOn = (one: SavedSession, wanted?: SessionView) => {
    const { tab, worker, view: usual, isUsual } = wayOf(one);
    if (worker.provider !== one.provider) return askHandOver(one, projectIn(app, one), worker);
    closeSession();
    if (tab && isUsual) return void showOpenTab(tab, from).catch(showError);
    const way = from && isUsual ? undefined : { accountId: worker.account?.id, view: wanted ?? usual };
    openSession(one, { from, accountId }, way).catch(showError);
  };
  const change = (one: SavedSession, patch: Chosen) => {
    const key = keyOf(one);
    setChosen((before) => ({ ...(before.key === key ? before : {}), ...patch, key }));
  };
  return { wayOf, goOn, change };
}

/** The arrows choose the next one, also from the field of the search; in the list the focus goes along. */
function useArrows(count: number, index: number, onStep: (index: number) => void) {
  const list = useRef<HTMLUListElement>(null);
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    const target = event.target as HTMLElement;
    const isRow = target.matches(".conversation > .menu__item");
    if (!step || !(isRow || target.matches(".conversations__search"))) return;
    event.preventDefault();
    const rows = [...(list.current?.querySelectorAll<HTMLElement>(".conversation > .menu__item") ?? [])];
    // The user may have come to another row than the chosen one with Tab.
    const next = (isRow ? rows.indexOf(target) : index) + step;
    if (next < 0 || next >= count) return;
    onStep(next);
    const row = rows[next];
    if (isRow) row?.focus();
    row?.scrollIntoView({ block: "nearest" });
  };
  return { list, onKeyDown };
}

/** Saved conversations of a project or of all. Each has its actions; below the list another account can be chosen. */
export function Conversations(props: Props) {
  const { app, query: words = "", from, ...given } = props;
  const [wanted, setWanted] = useState<Wanted>({ projectId: given.projectId, provider: given.provider });
  const [query, setQuery] = useState(words.slice(0, LONGEST_QUERY));
  const [isArchive, setArchive] = useState(false);
  const [renamed, setRenamed] = useState<SavedSession>();
  const [chosen, setChosen] = useState<string>();
  /** The key of the one the user looks into. */
  const [looked, setLooked] = useState<string>();
  const { found, listing, isGone, matchOf, olderOf, shown } = useFitting(app, wanted, query.trim(), isArchive);
  const listed = shown.slice(0, MAX_SHOWN);
  const index = Math.max(
    0,
    listed.findIndex((one) => keyOf(one) === chosen),
  );
  const { list, onKeyDown } = useArrows(listed.length, index, (next) => setChosen(keyOf(listed[next])));
  const current: SavedSession | undefined = listed[index];
  const ways = useWays(props, current);
  return (
    <>
      <form
        className="form"
        noValidate
        onKeyDown={onKeyDown}
        onSubmit={(event) => {
          event.preventDefault();
          if (current) ways.goOn(current);
        }}
      >
        <div className="form__line">
          <input
            className="field conversations__search"
            type="search"
            aria-label={t().past.search}
            placeholder={app.settings.searchTexts ? t().past.searchAll : t().past.searchHint}
            data-first-focus
            maxLength={LONGEST_QUERY}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              // The best one stands at the top again.
              setChosen(undefined);
            }}
          />
          {/* A conversation of another project or agent cannot go on in this chat. */}
          {!from && <Filters app={app} wanted={wanted} onChange={setWanted} />}
          <label className="form__check">
            <input type="checkbox" checked={isArchive} onChange={(event) => setArchive(event.target.checked)} />
            {t().past.archive}
          </label>
        </div>
        <ConversationSystems {...{ found, listing }} isProject={wanted.projectId !== undefined} />
        <ul className="folder-list" ref={list}>
          {listed.map((one) => (
            <ConversationRow
              key={keyOf(one)}
              {...{ app, one, query }}
              project={projectIn(app, one)}
              isGone={isGone(one)}
              isChosen={one === current}
              match={matchOf(one)}
              onChoose={() => setChosen(keyOf(one))}
              way={ways.wayOf(one)}
              isInPlace={from !== undefined}
              onGoOn={(view) => ways.goOn(one, view)}
              older={olderOf(one)}
              onChange={(patch, left = []) => {
                const gone = patch === null ? olderOf(one).filter(({ sessionId }) => !left.includes(sessionId)) : [];
                for (const { listed } of gone) if (listed) listing?.change(listed, null);
                listing?.change(one, patch);
              }}
              onLook={() => setLooked(keyOf(one))}
              onRename={() => setRenamed(one)}
            />
          ))}
          <Remarks found={found} count={shown.length} />
        </ul>
        {!wanted.projectId && <MissingNote found={found} />}
        {current && (
          <ContinueAs
            {...{ app, one: current }}
            project={projectIn(app, current)}
            way={ways.wayOf(current)}
            isInPlace={from !== undefined}
            onChange={(patch) => {
              ways.change(current, patch);
              // It stays the chosen one, also when a newer conversation comes to the top.
              setChosen(keyOf(current));
            }}
          />
        )}
      </form>
      <Viewed
        {...{ app, shown, looked }}
        onLook={(one) => {
          setLooked(one && keyOf(one));
          if (one) setChosen(keyOf(one));
        }}
        actionFor={(one) => actionOf(one, ways.wayOf(one))}
        onGoOn={ways.goOn}
      />
      {renamed && (
        <RenameDialog
          one={renamed}
          onChange={(patch) => listing?.change(renamed, patch)}
          onClose={() => setRenamed(undefined)}
        />
      )}
    </>
  );
}

function Remarks({ found, count }: { found: ReturnType<typeof useListing>["found"]; count: number }) {
  const isReading = found.isLooking || found.systems.some(({ env }) => systemState(found, env) === "reading");
  return (
    <>
      {isReading && <li className="remark">{t().past.reading}</li>}
      {!isReading && count === 0 && <li className="remark">{t().past.none}</li>}
      {count > MAX_SHOWN && <li className="remark">{t().past.more(MAX_SHOWN, count)}</li>}
    </>
  );
}

interface ViewedProps {
  app: AppState;
  shown: SavedSession[];
  /** The key of the one the user looks into. */
  looked: string | undefined;
  onLook(one: SavedSession | undefined): void;
  actionFor(one: SavedSession): string;
  onGoOn(one: SavedSession): void;
}

/** One of the list over the list, which stays as it is. */
function Viewed({ app, shown, looked, onLook, actionFor, onGoOn }: ViewedProps) {
  const index = looked === undefined ? -1 : shown.findIndex((one) => keyOf(one) === looked);
  if (index < 0) return null;
  const one = shown[index];
  const project = projectIn(app, one);
  const handOver = () => {
    onLook(undefined);
    askHandOver(one, project);
  };
  return (
    <ConversationViewer
      {...{ app, one, project, index }}
      count={shown.length}
      action={actionFor(one)}
      onStep={(next) => onLook(shown[next])}
      onGoOn={() => {
        onLook(undefined);
        onGoOn(one);
      }}
      onHandOver={canHandOver(app) ? handOver : undefined}
      onClose={() => onLook(undefined)}
      onDone={closeSession}
    />
  );
}
