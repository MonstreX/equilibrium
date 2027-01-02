import { isHost, serverOf } from "@shared/env";
import { isLocal } from "@shared/sites";
import { t } from "@shared/texts";
import type { BrowserTab, EnvId } from "@shared/types";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { addPicture, chatOf, withoutChat } from "../chat/last-shown";
import { IconButton } from "../components/IconButton";
import type { IconName } from "../icons/Icon";
import { useMachines, usePlace as useServer } from "../machines";
import { bridge, send, showError, showNotice, useView } from "../state";
import { PickingBar, PickingLayer, usePicker } from "./Picking";
import { usePlace } from "./place";
import { loadPage, useBrowser } from "./store";

function Address({ tab, url }: { tab: BrowserTab; url: string }) {
  /** What the user is typing; otherwise the field shows where the page is. */
  const [draft, setDraft] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const isNew = tab.url === "";
  useEffect(() => {
    if (isNew) field.current?.focus();
  }, [isNew]);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const address = (draft ?? url).trim();
    if (!address) return;
    bridge.invoke("browserNavigate", tab.id, address).then(() => {
      setDraft(null);
      field.current?.blur();
    }, showError);
  };
  return (
    <form className="browser__address" noValidate onSubmit={submit}>
      <input
        ref={field}
        className="field browser__field"
        aria-label={t().browser.address}
        placeholder={t().browser.addressHint}
        inputMode="url"
        spellCheck={false}
        autoComplete="off"
        value={draft ?? url}
        onFocus={(event) => event.target.select()}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") setDraft(null);
        }}
      />
    </form>
  );
}

/** Says that an agent is at work here, or what is left of its work. */
function AgentBar({ tabId, driven }: { tabId: string; driven: boolean }) {
  const size = useBrowser((view) => view.states[tabId]?.size);
  if (!driven && !size) return null;
  const texts = [driven && t().browser.driven, size && t().browser.size(size.width, size.height)];
  return (
    <p className="browser__agent" role="status">
      <span>{texts.filter(Boolean).join(". ")}</span>
      <button
        type="button"
        className="button"
        onClick={() => (driven ? send("browserTake", tabId) : send("browserAction", tabId, "realSize"))}
      >
        {driven ? t().browser.takeControl : t().browser.realSize}
      </button>
    </p>
  );
}

interface ActionProps {
  tabId: string;
  action: "back" | "forward" | "reload" | "devtools";
  label: string;
  /** The label with the key. */
  title?: string;
  icon: IconName;
  disabled?: boolean;
}

function Action({ tabId, action, label, title, icon, disabled }: ActionProps) {
  return (
    <IconButton
      icon={icon}
      label={label}
      title={title}
      disabled={disabled}
      onClick={() => send("browserAction", tabId, action)}
    />
  );
}

/** What is seen of the page goes into the field of the chat. */
async function shoot({ id, projectId }: BrowserTab): Promise<void> {
  const { app } = useView.getState();
  const chat = app && chatOf(app, projectId);
  if (!chat) return withoutChat(projectId);
  addPicture(chat.id, await bridge.invoke("browserShot", id));
  showNotice(t().picking.shot(chat.title));
}

/** What may be the reason, where the page does not know it. */
function useHint(env: EnvId, url: string): string | undefined {
  const server = serverOf(env);
  const { name, stage } = useServer(server ?? "");
  const noPages = useMachines(({ states }) => states.find(({ id }) => id === server)?.noPages);
  const { browser } = t();
  if (server === null) return !isHost(env) && isLocal(url) ? browser.wslHint : undefined;
  if (stage !== "online") return browser.serverGone(name);
  if (noPages) return noPages === "forbidden" ? browser.serverForbids(name) : browser.serverNoPort(name);
  return isLocal(url) ? browser.serverHint(name) : undefined;
}

/** Controls of a page. The page itself is drawn by the process of the window over the empty place below them. */
export function BrowserView({ tab, env }: { tab: BrowserTab; env: EnvId }) {
  const { id } = tab;
  const state = useBrowser((view) => view.states[id]);
  const driven = useBrowser((view) => view.driven.includes(id));
  const place = useRef<HTMLDivElement>(null);
  // An empty page would only hide the interface.
  const isThere = !state?.error && Boolean(state?.url || tab.url);
  const url = state?.url ?? "";
  const mayPick = isThere && !driven && url !== "" && state?.loading === false;
  const picker = usePicker(tab, url, mayPick);
  const { view, chat } = picker;
  usePlace(id, place, isThere && !view);
  useEffect(() => {
    loadPage(id).catch(showError);
  }, [id]);
  const { browser } = t();
  const hint = useHint(env, url);
  return (
    <section className={`browser${driven ? " browser--driven" : ""}`} aria-label={browser.name}>
      <header className="browser__bar">
        <Action tabId={id} action="back" label={browser.back} icon="back" disabled={!state?.canGoBack} />
        <Action tabId={id} action="forward" label={browser.forward} icon="forward" disabled={!state?.canGoForward} />
        <Action tabId={id} action="reload" label={browser.reload} title={browser.reloadKeys} icon="refresh" />
        {/* The address keeps its place, so that the page does not move. */}
        <div className="browser__middle">
          <Address tab={tab} url={state?.url || tab.url} />
          {view && <PickingBar picker={picker} />}
        </div>
        <span className="browser__loading" role="status">
          {state?.loading ? browser.loading : ""}
        </span>
        <IconButton
          icon="camera"
          label={t().picking.shoot}
          disabled={!isThere || view !== null}
          onClick={() => shoot(tab).catch(showError)}
        />
        <IconButton
          icon="pick"
          label={t().picking.choose}
          title={driven ? t().picking.driven : undefined}
          aria-pressed={view !== null}
          disabled={!mayPick}
          onClick={picker.toggle}
        />
        <Action tabId={id} action="devtools" label={browser.devTools} title={browser.devToolsKeys} icon="code" />
      </header>
      <AgentBar tabId={id} driven={driven} />
      <div className="browser__page" ref={place}>
        {state?.error && (
          <div className="hint">
            <p>{browser.failed(state.error)}</p>
            {hint && <p>{hint}</p>}
          </div>
        )}
        {view && chat && <PickingLayer tabId={id} chatId={chat.id} view={view} picker={picker} />}
      </div>
    </section>
  );
}
