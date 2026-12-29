import { t } from "@shared/texts";
import type { BackgroundWork } from "@shared/types";
import { useSeconds } from "../components/seconds";
import { bridge, showError } from "../state";
import { clock } from "../status/turns";
import { FoldingPanel } from "./FoldingPanel";
import { count as compact } from "./InfoPanel";
import { foldWork, useChats } from "./store";
import { describeTool, shownCommand } from "./tools";

const KINDS = ["agent", "command", "other"] as const;

/** `2 agents, 1 command`. */
function countOf(work: BackgroundWork[]): string {
  const { counts } = t().work;
  return KINDS.flatMap((kind) => {
    const count = work.filter((one) => one.kind === kind).length;
    return count > 0 ? [counts[kind](count)] : [];
  }).join(", ");
}

const textOf = ({ kind, text }: BackgroundWork): string =>
  (kind === "command" ? shownCommand(text) : text) || t().work.kinds[kind];

function WorkRow({ tabId, work, now }: { tabId: string; work: BackgroundWork; now: number }) {
  const { id, kind, note, tool, tokens, since } = work;
  const text = textOf(work);
  // The name of an action alone; the agent does not tell more of it.
  const does = note || (tool && describeTool(tool, {}, "").title);
  const stop = () => bridge.invoke("chatStopWork", tabId, id).catch(showError);
  return (
    <li className="tasks__task tasks__task--in_progress">
      <span className="tasks__sign" />
      <span className="tasks__work">
        <span className="tasks__kind">{t().work.kinds[kind]}</span>
        <span className="tasks__text" title={text}>
          {text}
        </span>
        {does && <span className="tasks__now">{does}</span>}
      </span>
      {tokens !== undefined && <span className="tasks__count">{t().work.tokens(compact().format(tokens))}</span>}
      <span className="tasks__count">{clock(now - since)}</span>
      <button type="button" className="tasks__stop" aria-label={t().work.stopOne(text)} onClick={stop}>
        {t().work.stop}
      </button>
    </li>
  );
}

/** What the agent does beside its answer, over the message field, as long as it goes on. */
export function WorkPanel({ tabId, work }: { tabId: string; work: BackgroundWork[] }) {
  const folded = useChats((view) => view.foldedWork[tabId] ?? false);
  const now = useSeconds(work.length > 0);
  if (work.length === 0) return null;
  return (
    <FoldingPanel
      {...{ name: t().work.title, count: countOf(work), now: textOf(work[0]), folded }}
      onFold={(value) => foldWork(tabId, value)}
    >
      <ul className="tasks__list tasks__list--works">
        {work.map((one) => (
          <WorkRow key={one.id} tabId={tabId} work={one} now={now} />
        ))}
      </ul>
    </FoldingPanel>
  );
}
