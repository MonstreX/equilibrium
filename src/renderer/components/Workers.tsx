import { aboutAgent } from "@shared/agents";
import type { AgentCheck, SessionView } from "@shared/session-choice";
import { t } from "@shared/texts";
import type { Account, Project } from "@shared/types";
import { useEffect, useId, useLayoutEffect, useRef } from "react";
import { canWork, keyOfWorker, tellCheck, type Worker } from "../choices";
import { loginFor } from "../login";
import { send, showError, useView } from "../state";
import { AccountSign } from "./AccountSign";
import { NewAccount } from "./NewAccount";
import { ProviderIcon } from "./ProviderIcon";
import { UsageView, useNow } from "./UsageView";

interface RowProps {
  worker: Worker;
  check: AgentCheck | undefined;
  isChosen: boolean;
  /** Of the group of radio buttons. */
  group: string;
  onChoose(): void;
  onLogin(): void;
}

function WorkerRow({ worker, check, isChosen, group, onChoose, onLogin }: RowProps) {
  const { provider, account } = worker;
  const limits = useView((view) => (account ? view.app?.limits[account.id] : undefined));
  const { text, isWarning } = tellCheck(check, limits, useNow());
  const { longName, installPage } = aboutAgent(provider);
  return (
    <li className="worker">
      <label className="worker__choice">
        <input
          type="radio"
          name={group}
          checked={isChosen}
          disabled={!canWork(check)}
          data-first-focus={isChosen || undefined}
          onChange={onChoose}
        />
        <ProviderIcon provider={provider} />
        <span className="worker__agent">{longName}</span>
        <span className="worker__names">
          {account && <AccountSign account={account} />}
          <span className="worker__account">{account?.name}</span>
        </span>
        <span className={`worker__state${isWarning ? " worker__state--warning" : ""}`} title={check?.reason}>
          {text}
        </span>
        {account && canWork(check) && <UsageView accountId={account.id} />}
      </label>
      {check?.state === "loggedOut" && (
        <button type="button" className="button" onClick={onLogin}>
          {t().session.login}
        </button>
      )}
      {check?.state === "missing" && installPage && (
        <button type="button" className="button" onClick={() => send("openLink", installPage)}>
          {t().session.install}
        </button>
      )}
    </li>
  );
}

/** A field that cannot be used any more has no focus: the check may have said so of the one that had it. */
function useKeptFocus(chosen: string | undefined) {
  const list = useRef<HTMLUListElement>(null);
  // At once and not with the next frame, as the browser does it: until then such a field swallows Esc.
  useLayoutEffect(() => {
    list.current?.querySelector<HTMLElement>(":disabled:focus")?.blur();
  });
  useEffect(() => {
    const isLost = document.activeElement?.matches("body, dialog, :disabled") ?? true;
    if (chosen && isLost) list.current?.querySelector<HTMLElement>("[data-first-focus]")?.focus();
  }, [chosen]);
  return list;
}

interface ListProps {
  workers: Worker[];
  checkOf(worker: Worker): AgentCheck | undefined;
  chosen: Worker | undefined;
  /** With the key of the worker, see `keyOfWorker`. */
  onChoose(key: string): void;
  onLogin(worker: Worker): void;
}

/** Agents and accounts to choose from, with what is to be known of each. */
export function WorkerList({ workers, checkOf, chosen, onChoose, onLogin }: ListProps) {
  const group = useId();
  const chosenKey = chosen && keyOfWorker(chosen);
  const list = useKeptFocus(chosenKey);
  return (
    <ul ref={list} className="folder-list worker-list" aria-label={t().session.worker}>
      {workers.map((one) => (
        <WorkerRow
          key={keyOfWorker(one)}
          worker={one}
          check={checkOf(one)}
          isChosen={keyOfWorker(one) === chosenKey}
          group={group}
          onChoose={() => onChoose(keyOfWorker(one))}
          onLogin={() => onLogin(one)}
        />
      ))}
    </ul>
  );
}

interface AddProps {
  project: Project;
  /** How the session opens after the login. */
  view: SessionView;
  /** The tab that goes on under the new account, if it is one of its agent. */
  back?: { tabId: string; provider: string };
  onClose(): void;
  onBack(): void;
}

/** A new account, and then its login. */
export function AddFirst({ project, view, back, onClose, onBack }: AddProps) {
  const form = useRef<HTMLDivElement>(null);
  useEffect(() => form.current?.querySelector<HTMLElement>("[data-first-focus]")?.focus(), []);
  const login = (account: Account) => {
    // The user may have closed the window while the profile was being made.
    if (!form.current) return;
    onClose();
    const { provider } = account;
    loginFor(project, { provider, account }, view, back?.provider === provider ? back.tabId : undefined).catch(
      showError,
    );
  };
  return (
    <div ref={form} className="form">
      <p className="remark">{t().session.newAccount}</p>
      <NewAccount env={project.env} canLogin onAdded={login}>
        <button type="button" className="button" onClick={onBack}>
          {t().session.back}
        </button>
      </NewAccount>
    </div>
  );
}
