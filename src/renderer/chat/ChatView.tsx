import { isServer } from "@shared/env";
import { t } from "@shared/texts";
import type { ChatInfo, ChatTab, Project } from "@shared/types";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { bridge, send } from "../state";
import { ChatSearch, useSearchKey } from "./ChatSearch";
import { SwitchNext } from "./Chooser";
import { Composer } from "./Composer";
import { Feed } from "./Feed";
import { LinkedFiles } from "./links";
import { FailedWays, Needs, neededIn } from "./Needs";
import { Quote } from "./Quote";
import { loadChat, showConversations, showEarlier, useChats } from "./store";
import { TaskPanel } from "./TaskPanel";
import { busyOf } from "./Working";
import { WorkPanel } from "./WorkPanel";

const WORKS: ChatInfo["status"][] = ["working", "attention"];

export function ChatView({ tab, project }: { tab: ChatTab; project: Project }) {
  const chat = useChats((view) => view.chats[tab.id]);
  const failed = useChats((view) => view.failed[tab.id]);
  const base = useMemo(() => ({ projectId: project.id, folder: "" }), [project.id]);
  const live = useMemo(() => ({ tab, project }), [tab, project]);
  const loadEarlier = useCallback(async () => {
    const older = await bridge.invoke("chatEarlier", tab.id);
    return () => showEarlier(tab.id, older);
  }, [tab.id]);
  const list = useRef<HTMLDivElement>(null);
  const [search, closeSearch] = useSearchKey();
  useEffect(() => loadChat(tab.id), [tab.id]);
  // The conversations of a server cannot be looked for yet (ADR-0015).
  const hasPast = !isServer(project.env);
  if (!chat && failed) {
    return (
      <div className="chat__failed" role="alert">
        <p>{t().chat.notOpened}</p>
        <p className="chat__reason">{failed}</p>
        <div className="chat__ways">
          <FailedWays tab={tab} project={project} />
          <button type="button" className="button" onClick={() => loadChat(tab.id)}>
            {t().chat.tryAgain}
          </button>
          {hasPast && (
            <button type="button" className="button" onClick={() => showConversations(tab)}>
              {t().chat.chooseOther}
            </button>
          )}
        </div>
      </div>
    );
  }
  if (!chat) return <p className="hint">{t().chat.opening}</p>;
  const { info, items } = chat;
  const works = WORKS.includes(info.status);
  const need = neededIn(items);
  const endSearch = () => {
    closeSearch();
    list.current?.closest(".chat")?.querySelector<HTMLElement>(".composer__text")?.focus();
  };
  return (
    <div className="chat">
      {search && <ChatSearch list={list} asked={search} onClose={endSearch} />}
      <LinkedFiles value={base}>
        <Feed
          {...{ list, items, works, live }}
          busy={busyOf(info.status, items)}
          folder={project.path}
          loadEarlier={info.hasEarlier ? loadEarlier : undefined}
          empty={
            <>
              <p>{t().chat.empty(project.path)}</p>
              {hasPast && (
                <button type="button" className="button" onClick={() => showConversations(tab)}>
                  {t().chat.continuePast}
                </button>
              )}
            </>
          }
        />
      </LinkedFiles>
      <Quote tabId={tab.id} list={list} />
      {need && <Needs {...{ tab, project, need }} />}
      {need !== "install" && (info.status === "error" || (info.status === "closed" && !tab.switchTo)) && (
        <div className="chat__stopped">
          <span>{t().chat.agentStopped}</span>
          <button type="button" className="button" onClick={() => send("chatRestart", tab.id)}>
            {t().words.startAgain}
          </button>
        </div>
      )}
      <TaskPanel tab={tab} items={items} works={works} />
      <WorkPanel tabId={tab.id} work={info.background ?? []} />
      <SwitchNext tab={tab} project={project} />
      <Composer info={info} tab={tab} searching={search !== null} />
    </div>
  );
}
