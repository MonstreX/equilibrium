import { accountOfTab } from "@shared/accounts";
import { aboutAgent } from "@shared/agents";
import { perLanguage, t } from "@shared/texts";
import type { ChatInfo, ChatReport, ChatTab, Limits } from "@shared/types";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { IconButton } from "../components/IconButton";
import { useNow } from "../components/UsageView";
import { limitsTime, resetTime } from "../limits";
import { bridge, useView } from "../state";
import { duration } from "../terminal/text";
import { modeName } from "./ChatOptions";
import { CopyButton } from "./Markdown";
import { type Meter, metersOf } from "./report";
import type { InfoPage } from "./suggest";

const PAGES: InfoPage[] = ["status", "usage"];

export const count = perLanguage((language) => new Intl.NumberFormat(language, { notation: "compact" }));
const money = perLanguage((language) => new Intl.NumberFormat(language, { style: "currency", currency: "USD" }));

/** Asks the agent when the panel opens, and once more when another agent has taken the place of the first. */
function useReport({ tabId, status }: ChatInfo, accountId: string | undefined) {
  const [answer, setAnswer] = useState<{ report: ChatReport | null; accountId?: string }>({ report: null });
  const [reading, setReading] = useState(true);
  const [problem, setProblem] = useState("");
  const starting = status === "starting";
  // The account changes before its agent starts, and a stopped agent does not start by itself.
  const owner = useRef(accountId);
  useEffect(() => {
    owner.current = accountId;
  }, [accountId]);
  useEffect(() => {
    if (starting) return setAnswer({ report: null });
    const asked = owner.current;
    let current = true;
    setReading(true);
    setProblem("");
    bridge
      .invoke("chatReport", tabId)
      .then(
        (report) => current && setAnswer({ report, accountId: asked }),
        (error: Error) => current && setProblem(error.message),
      )
      .finally(() => current && setReading(false));
    return () => {
      current = false;
    };
  }, [tabId, starting]);
  return { report: answer.accountId === accountId ? answer.report : null, reading, problem };
}

function MeterRow({ meter: { part, name, percent, level, resetsAt }, now }: { meter: Meter; now: number }) {
  return (
    <li className={`meter usage__part--${part}`}>
      <span className="meter__name">{name}</span>
      <span className="usage__track meter__track">
        <span className="usage__fill" style={{ inlineSize: `${percent}%` }} />
      </span>
      <span className={`meter__percent usage__percent--${level}`}>{percent}%</span>
      <span className="meter__reset">{resetsAt !== null && t().info.resets(resetTime(resetsAt, now))}</span>
    </li>
  );
}

function Models({ models }: Pick<ChatReport, "models">) {
  const { info } = t();
  const known = (value: number | undefined, format: Intl.NumberFormat) =>
    value === undefined ? "" : format.format(value);
  return (
    <table className="info__table">
      <thead>
        <tr>
          {[info.model, info.input, info.output, info.cacheRead, info.cacheWrite, info.cost].map((name) => (
            <th key={name} scope="col">
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {models.map(({ name, input, output, cacheRead, cacheWrite, costUsd }) => (
          <tr key={name ?? ""}>
            <th scope="row">{name ?? info.allModels}</th>
            <td>{count().format(input)}</td>
            <td>{count().format(output)}</td>
            <td>{count().format(cacheRead)}</td>
            <td>{known(cacheWrite, count())}</td>
            <td>{known(costUsd, money())}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Session({ costUsd, answerMs, wholeMs, linesAdded, linesRemoved }: NonNullable<ChatReport["session"]>) {
  const { info } = t();
  const tiles: [string, ReactNode][] = [
    [info.apiCost, money().format(costUsd)],
    [info.answerTime, duration(answerMs / 1000)],
    [info.wholeTime, duration(wholeMs / 1000)],
    [
      info.lines,
      <>
        <span className="patch__added">+{linesAdded}</span> <span className="patch__removed">−{linesRemoved}</span>
      </>,
    ],
  ];
  return (
    <dl className="info__tiles">
      {tiles.map(([name, value]) => (
        <div key={name} className="info__tile">
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

interface UsageProps {
  report: ChatReport | null;
  /** The limits from before, if the agent has not told new ones. */
  saved: Limits | undefined;
  meters: Meter[];
}

function Usage({ report, saved, meters }: UsageProps) {
  const now = useNow();
  const hasLimits = meters.some(({ part }) => part !== "context");
  return (
    <>
      <ul className="info__meters">
        {meters.map((meter) => (
          <MeterRow key={meter.id} meter={meter} now={now} />
        ))}
      </ul>
      {!hasLimits && <p className="info__note">{t().info.noLimits}</p>}
      {hasLimits && saved && <p className="info__note">{limitsTime(saved)}</p>}
      {(report?.session || !!report?.models.length) && <h3 className="info__title">{t().info.session}</h3>}
      {report?.session && <Session {...report.session} />}
      {!!report?.models.length && <Models models={report.models} />}
    </>
  );
}

function Servers({ servers }: Pick<ChatReport, "servers">) {
  const words: Record<string, string> = t().info.serverStates;
  return (
    <ul>
      {servers.map(({ name, status }) => (
        <li key={name} className={`info__server info__server--${status}`}>
          {name} <span className="info__note">{words[status] ?? status}</span>
        </li>
      ))}
    </ul>
  );
}

interface PageProps {
  tab: ChatTab;
  info: ChatInfo;
  report: ChatReport | null;
}

function Status({ tab, info: chatInfo, report }: PageProps) {
  const { sessionId, models, model, effort, permissionMode } = chatInfo;
  const app = useView((view) => view.app);
  const { info, chat } = t();
  const account = app ? accountOfTab(app, tab) : undefined;
  const lines: [string, ReactNode][] = [
    [info.agent, [aboutAgent(tab.provider).name, report?.version].filter(Boolean).join(" ")],
    [
      info.session,
      sessionId && (
        <>
          <code>{sessionId}</code> <CopyButton text={sessionId} />
        </>
      ),
    ],
    [info.folder, app?.projects.find(({ id }) => id === tab.projectId)?.path],
    [info.account, [account?.name, report?.email].filter(Boolean).join(" · ")],
    [info.organization, report?.organization],
    [info.plan, report?.plan],
    [chat.model, models.find(({ id }) => id === model)?.name ?? model],
    ["Effort", effort],
    [chat.permissions, modeName(tab.provider, chatInfo, permissionMode)],
    [info.servers, !!report?.servers.length && <Servers servers={report.servers} />],
  ];
  return (
    <dl className="info__lines">
      {lines.map(
        ([name, value]) =>
          value && (
            <div key={name} className="info__line">
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ),
      )}
    </dl>
  );
}

/** Esc in a dialog, in a menu, in an open list or in a field outside of the chat is for them. */
export function isElsewhere(target: EventTarget | null): boolean {
  if (document.querySelector("dialog[open], :popover-open, select:open")) return true;
  return target instanceof Element && target.matches("input, textarea") && !target.closest(".chat");
}

/** Esc closes a panel over the text field. */
export function useEscape(searching: boolean, onClose: () => void): void {
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      // The list of commands and files is above the panel and closes first, and so does the search.
      if (searching || event.key !== "Escape" || event.defaultPrevented || isElsewhere(event.target)) return;
      event.preventDefault();
      onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [searching, onClose]);
}

interface Props {
  tab: ChatTab;
  info: ChatInfo;
  page: InfoPage;
  /** The search in the conversation is open. */
  searching: boolean;
  onPage(page: InfoPage): void;
  onClose(): void;
}

/** What `/status` and `/usage` show in a terminal: two pages over the text field, until Esc. */
export function InfoPanel({ tab, info, page, searching, onPage, onClose }: Props) {
  const accountId = useView(({ app }) => (app ? accountOfTab(app, tab)?.id : undefined));
  const { report, reading, problem } = useReport(info, accountId);
  const known = useView(({ app }) => (accountId ? app?.limits[accountId] : undefined));
  const saved = report?.limits.length ? undefined : known;
  const now = useNow();
  useEscape(searching, onClose);
  return (
    <section className="info" aria-label={t().info[page]}>
      <header className="info__header">
        {PAGES.map((one) => (
          <button
            key={one}
            type="button"
            className="side-panel__view"
            aria-pressed={one === page}
            onClick={() => onPage(one)}
          >
            {t().info[one]}
          </button>
        ))}
        <span className="info__reading" role="status">
          {reading && t().info.reading}
        </span>
        <IconButton icon="close" label={t().info.close} onClick={onClose} />
      </header>
      <div className="info__page">
        {[problem, ...(report?.problems ?? [])].filter(Boolean).map((reason) => (
          <p key={reason} className="info__note">
            {t().info.failed(reason)}
          </p>
        ))}
        {page === "usage" ? (
          <Usage
            report={report}
            saved={saved}
            meters={metersOf(report, known, info.contextPercent ?? tab.context, now)}
          />
        ) : (
          <Status tab={tab} info={info} report={report} />
        )}
      </div>
    </section>
  );
}
