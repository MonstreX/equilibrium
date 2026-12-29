import type { SavedSession } from "@shared/api";
import { LONGEST_QUERY } from "@shared/sessions";
import { t } from "@shared/texts";
import type { AppState, Project } from "@shared/types";
import { useMemo, useState } from "react";
import { isRunning, sessionsOf, systemState, useListing } from "../listing";
import { matches, openSession, useGoneFolders, type Wanted, type Way } from "../sessions";
import { type PastConversations, showError, useView } from "../state";
import { useTextMatches } from "../texts";
import { AgentFilter } from "./AgentSelect";
import { askHandOver, canHandOver, RenameDialog } from "./ConversationItems";
import { ConversationRow } from "./ConversationRow";
import { ConversationSystems, MissingNote } from "./ConversationSystems";
import { ConversationViewer } from "./ConversationViewer";
import { Modal } from "./Dialogs";

/** More of them would only slow the window down; the search looks at all of them. */
const MAX_SHOWN = 200;

/** Copies in several folders have the same number. */
const keyOf = ({ env, provider, sessionId, place }: SavedSession) => `${env} ${provider} ${sessionId} ${place}`;

const close = () => useView.setState({ conversationsOf: null });

/** Saved conversations of a project or of all; a click goes on with one of them, its menu does the rest. */
export function ConversationsDialog() {
  const wanted = useView((view) => view.conversationsOf);
  const app = useView((view) => view.app);
  return wanted && app ? <Conversations app={app} {...wanted} /> : null;
}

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
        {app.projects.map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
      <AgentFilter value={wanted.provider} onChange={(provider) => onChange({ ...wanted, provider })} />
    </>
  );
}

function Conversations({ app, query: words = "", from, ...given }: PastConversations & { app: AppState }) {
  const account = app.accounts.find(({ id }) => id === given.accountId);
  const [wanted, setWanted] = useState<Wanted>({
    projectId: given.projectId,
    provider: given.provider ?? account?.provider,
  });
  const [query, setQuery] = useState(words.slice(0, LONGEST_QUERY));
  const [isArchive, setArchive] = useState(false);
  const [renamed, setRenamed] = useState<SavedSession>();
  /** The key of the one the user looks at. */
  const [looked, setLooked] = useState<string>();
  const { found, listing } = useListing(app, wanted);
  const all = useMemo(() => sessionsOf(found), [found]);
  const isReading = found.isLooking || found.systems.some(({ env }) => systemState(found, env) === "reading");
  const change = (one: SavedSession, patch: Partial<SavedSession> | null) => listing?.change(one, patch);
  // A look at the folders would start a system that is not running.
  const isGone = useGoneFolders(useMemo(() => all.filter(({ env }) => isRunning(found, env)), [all, found]));
  const matchOf = useTextMatches(query.trim(), found.texts.turn);
  const projectOf = (id: string | undefined) => app.projects.find((project) => project.id === id);
  const shown = all.filter(
    (one) =>
      one.isArchived === isArchive &&
      (matches(one, query.trim(), projectOf(one.projectId)?.name) || matchOf(one) !== undefined),
  );
  const index = looked === undefined ? -1 : shown.findIndex((one) => keyOf(one) === looked);
  const accountIdOf = ({ provider }: SavedSession) => (account?.provider === provider ? account.id : undefined);
  return (
    <Modal title={t().past.title} look="list" onClose={close}>
      <div className="form">
        <div className="form__line">
          <input
            className="field conversations__search"
            type="search"
            aria-label={t().past.search}
            placeholder={app.settings.searchTexts ? t().past.searchAll : t().past.searchHint}
            data-first-focus
            maxLength={LONGEST_QUERY}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {/* A conversation of another project or agent cannot go on in this chat. */}
          {!from && <Filters app={app} wanted={wanted} onChange={setWanted} />}
          <label className="form__check">
            <input type="checkbox" checked={isArchive} onChange={(event) => setArchive(event.target.checked)} />
            {t().past.archive}
          </label>
        </div>
        <ConversationSystems {...{ found, listing }} isProject={wanted.projectId !== undefined} />
        <ul className="folder-list">
          {shown.slice(0, MAX_SHOWN).map((one) => (
            <ConversationRow
              key={keyOf(one)}
              {...{ app, one, from }}
              project={projectOf(one.projectId)}
              isGone={isGone(one)}
              match={matchOf(one)}
              query={query}
              accountId={accountIdOf(one)}
              onChange={(patch) => change(one, patch)}
              onLook={() => setLooked(keyOf(one))}
              onRename={() => setRenamed(one)}
              onDone={close}
            />
          ))}
          {isReading && <li className="remark">{t().past.reading}</li>}
          {!isReading && shown.length === 0 && <li className="remark">{t().past.none}</li>}
          {shown.length > MAX_SHOWN && <li className="remark">{t().past.more(MAX_SHOWN, shown.length)}</li>}
        </ul>
        {!wanted.projectId && <MissingNote found={found} />}
      </div>
      {index >= 0 && (
        <Viewed
          {...{ app, shown, index, from }}
          accountId={accountIdOf(shown[index])}
          project={projectOf(shown[index].projectId)}
          onStep={(next) => setLooked(keyOf(shown[next]))}
          onClose={() => setLooked(undefined)}
        />
      )}
      {renamed && (
        <RenameDialog
          one={renamed}
          onChange={(patch) => change(renamed, patch)}
          onClose={() => setRenamed(undefined)}
        />
      )}
    </Modal>
  );
}

interface ViewedProps extends Way {
  app: AppState;
  shown: SavedSession[];
  index: number;
  project: Project | undefined;
  onStep(index: number): void;
  onClose(): void;
}

/** One of the list over the list, which stays as it is. */
function Viewed({ app, shown, index, project, from, accountId, ...rest }: ViewedProps) {
  const one = shown[index];
  const handOver = () => {
    close();
    askHandOver(one, project);
  };
  const goOn = () => {
    openSession(one, { from, accountId }).catch(showError);
    close();
  };
  return (
    <ConversationViewer
      {...{ app, one, project, index, ...rest }}
      count={shown.length}
      onGoOn={goOn}
      onHandOver={canHandOver(app) ? handOver : undefined}
      onDone={close}
    />
  );
}
