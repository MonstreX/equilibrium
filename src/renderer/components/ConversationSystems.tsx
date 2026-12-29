import { t } from "@shared/texts";
import type { EnvId } from "@shared/types";
import { envName } from "../accounts";
import { resetTime } from "../limits";
import { dataTime, type Found, type Listing, partsOf, searchState, systemState } from "../listing";
import { showError } from "../state";
import { IconButton } from "./IconButton";
import { useNow } from "./UsageView";

interface Props {
  found: Found;
  listing: Listing | null;
}

function System({ found, listing, env }: Props & { env: EnvId }) {
  const now = useNow();
  const words = t().past;
  const state = systemState(found, env);
  const parts = partsOf(found, env);
  const count = parts.reduce((sum, { sessions }) => sum + sessions.length, 0);
  const at = dataTime(found, env);
  const problems = parts.flatMap(({ problem }) => problem ?? []).join("\n");
  const isShown = state !== "skipped";
  return (
    <span className="system">
      <label className="form__check">
        <input type="checkbox" checked={isShown} onChange={(event) => listing?.choose(env, event.target.checked)} />
        {envName(env)}
      </label>
      {isShown && (count > 0 || state === "done") && <span className="system__count">{count}</span>}
      <span className={`system__state system__state--${state}`} title={problems || undefined}>
        {words.states[state]}
        {isShown && at !== undefined && ` · ${words.asOf(resetTime(at, now))}`}
      </span>
      {state === "stopped" && (
        <IconButton icon="play" label={words.startSystem(envName(env))} onClick={() => listing?.start(env)} />
      )}
    </span>
  );
}

/** How far the messages have been read, and whether some of them are missing in the search. */
function TextNote({ found }: Pick<Props, "found">) {
  const { total, left, state, isPartial } = found.texts;
  const { reading, paused, partial } = t().past.texts;
  if (state === "done") return isPartial ? <span className="system__state">{partial}</span> : null;
  // Not 100 before everything has been read.
  const percent = Math.min(99, Math.floor(((total - left) / Math.max(1, total)) * 100));
  return <span className="system__state">{(state === "paused" ? paused : reading)(Math.max(0, percent))}</span>;
}

/** The systems with their states, but not for one project, and the control over the search. */
export function ConversationSystems({ found, listing, isProject }: Props & { isProject: boolean }) {
  const words = t().past;
  const state = searchState(found);
  return (
    <fieldset className="systems" aria-label={words.systems}>
      {!isProject && found.systems.map(({ env }) => <System key={env} {...{ found, listing, env }} />)}
      <TextNote found={found} />
      <span className="systems__buttons">
        {state === "reading" ? (
          <IconButton icon="pause" label={words.pause} onClick={() => listing?.pause()} />
        ) : (
          state === "paused" && <IconButton icon="play" label={words.resume} onClick={() => listing?.goOn()} />
        )}
        <IconButton icon="refresh" label={words.refresh} onClick={() => void listing?.refresh().catch(showError)} />
      </span>
    </fieldset>
  );
}

/** Tells that not everything is shown. While the search goes on, that is no news. */
export function MissingNote({ found }: Pick<Props, "found">) {
  const names = found.systems
    .filter(({ env }) => ["stopped", "paused", "failed"].includes(systemState(found, env)))
    .map(({ env }) => envName(env));
  if (names.length === 0) return null;
  return (
    <p className="remark conversations__missing" role="status">
      {t().past.missing(names.join(", "))}
    </p>
  );
}
