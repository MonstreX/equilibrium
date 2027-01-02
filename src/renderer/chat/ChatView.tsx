import { t } from "@shared/texts";
import type { ChatImage, ChatInfo, ChatTab, Project } from "@shared/types";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { Loading } from "../components/Loading";
import { Snake } from "../components/Snake";
import { useIsAway } from "../machines";
import { bridge, send, showError } from "../state";
import { ChatSearch, useSearchKey } from "./ChatSearch";
import { SwitchNext } from "./Chooser";
import { Composer } from "./Composer";
import { Feed } from "./Feed";
import { addPicture } from "./last-shown";
import { LinkedFiles } from "./links";
import { FailedWays, Needs, neededIn } from "./Needs";
import { type LoadPicture, PictureSource, PictureTaker } from "./PictureViews";
import { Quote } from "./Quote";
import { loadChat, showConversations, showEarlier, useChats } from "./store";
import { TaskPanel } from "./TaskPanel";
import { busyOf } from "./Working";
import { WorkPanel } from "./WorkPanel";

const WORKS: ChatInfo["status"][] = ["working", "attention"];

/** What was said can be read and a message written meanwhile; the agent gets it when it is there. */
const AgentStarts = () => (
  <div className="agent-starts">
    <p className="agent-starts__text" role="status">
      <span className="loading__sign">
        <Snake />
      </span>
      {t().chat.starting}
    </p>
  </div>
);

export function ChatView({ tab, project }: { tab: ChatTab; project: Project }) {
  const chat = useChats((view) => view.chats[tab.id]);
  const failed = useChats((view) => view.failed[tab.id]);
  const base = useMemo(() => ({ projectId: project.id, folder: "", chatId: tab.id }), [project.id, tab.id]);
  const live = useMemo(() => ({ tab, project }), [tab, project]);
  const loadEarlier = useCallback(async () => {
    const older = await bridge.invoke("chatEarlier", tab.id);
    return () => showEarlier(tab.id, older);
  }, [tab.id]);
  const loadPicture = useCallback<LoadPicture>((ask) => bridge.invoke("chatPicture", tab.id, ask), [tab.id]);
  const list = useRef<HTMLDivElement>(null);
  const [search, closeSearch] = useSearchKey();
  // After a cut everything is read anew: the core on the server goes on without the window.
  const isAway = useIsAway(project.id);
  useEffect(() => {
    if (!isAway) loadChat(tab.id);
  }, [tab.id, isAway]);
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
          <button type="button" className="button" onClick={() => showConversations(tab)}>
            {t().chat.chooseOther}
          </button>
        </div>
      </div>
    );
  }
  // Nothing is read without the connection, and the line above says so.
  if (!chat && isAway) return null;
  if (!chat) return <Loading text={t().chat.opening} more={t().chat.openingLong} />;
  const { info, items } = chat;
  const works = WORKS.includes(info.status);
  const need = neededIn(items);
  const busy = busyOf(info.status, items);
  const take = (image: ChatImage) => {
    try {
      addPicture(tab.id, image);
      list.current?.closest(".chat")?.querySelector<HTMLElement>(".composer__text")?.focus();
    } catch (error) {
      showError(error);
    }
  };
  const endSearch = () => {
    closeSearch();
    list.current?.closest(".chat")?.querySelector<HTMLElement>(".composer__text")?.focus();
  };
  return (
    <div className="chat">
      {search && <ChatSearch list={list} asked={search} onClose={endSearch} />}
      <LinkedFiles value={base}>
        <PictureSource value={loadPicture}>
          <PictureTaker value={take}>
            <Feed
              {...{ list, items, works, live }}
              busy={busy}
              folder={project.path}
              loadEarlier={info.hasEarlier ? loadEarlier : undefined}
              empty={
                <>
                  <p>{t().chat.empty(project.path)}</p>
                  <button type="button" className="button" onClick={() => showConversations(tab)}>
                    {t().chat.continuePast}
                  </button>
                </>
              }
            />
          </PictureTaker>
        </PictureSource>
      </LinkedFiles>
      {/* With a message the sign stands beside that. */}
      {info.status === "starting" && !busy && !isAway && <AgentStarts />}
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
