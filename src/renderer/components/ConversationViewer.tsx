import type { Look, SavedSession } from "@shared/api";
import { t } from "@shared/texts";
import type { AppState, Project } from "@shared/types";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChatSearch, useSearchKey } from "../chat/ChatSearch";
import { Feed } from "../chat/Feed";
import { LinkedFiles } from "../chat/links";
import { type LoadPicture, PictureSource } from "../chat/PictureViews";
import { bridge, send } from "../state";
import { ConversationFacts } from "./ConversationFacts";
import { Modal } from "./Dialogs";
import { IconButton } from "./IconButton";

interface Shown extends Look {
  id: string;
}

/** The saved messages, or why they cannot be read. Nothing while they are being read. */
function useLook({ env, provider, sessionId, folder, place }: SavedSession): {
  look?: Shown;
  failed?: string;
  loadEarlier(): Promise<() => void>;
} {
  const [look, setLook] = useState<Shown>();
  const [failed, setFailed] = useState<string>();
  useEffect(() => {
    const id = crypto.randomUUID();
    let isCurrent = true;
    bridge.invoke("lookInto", id, { env, provider, sessionId, folder, place }).then(
      (found) => isCurrent && setLook({ id, ...found }),
      (error: Error) => isCurrent && setFailed(error.message || t().chat.unknownReason),
    );
    return () => {
      isCurrent = false;
      send("lookAway", id);
    };
  }, [env, provider, sessionId, folder, place]);
  const id = look?.id ?? "";
  const loadEarlier = useCallback(async () => {
    const { items, hasEarlier } = await bridge.invoke("lookEarlier", id);
    return () => setLook((now) => (now?.id === id ? { ...now, items: [...items, ...now.items], hasEarlier } : now));
  }, [id]);
  return { look, failed, loadEarlier };
}

/** A click beside the messages gives the focus to the dialog itself. */
const isHere = (target: EventTarget | null) => target instanceof Element && target.closest(".modal--viewer") !== null;

interface MessagesProps {
  one: SavedSession;
  project: Project | undefined;
  /** The user goes through the list with the buttons. */
  isStepped: boolean;
  /** A file or a page has been opened in the window behind the dialogs. */
  onLeave(): void;
}

function Messages({ one, project, isStepped, onLeave }: MessagesProps) {
  const { look, failed, loadEarlier } = useLook(one);
  const list = useRef<HTMLDivElement>(null);
  const [search, closeSearch] = useSearchKey(isHere);
  const projectId = project?.id;
  const base = useMemo(() => {
    const around = async (opening: () => Promise<unknown>) => {
      // Nothing opens in a project that is inactive.
      if (projectId) await bridge.invoke("setActiveProject", projectId);
      await opening();
      onLeave();
    };
    return { projectId, folder: "", around };
  }, [projectId, onLeave]);
  // The arrows and the page keys scroll it at once. The dialog itself has given the focus to its first button.
  const isRead = look !== undefined;
  const lookId = look?.id ?? "";
  const loadPicture = useCallback<LoadPicture>((ask) => bridge.invoke("lookPicture", lookId, ask), [lookId]);
  useEffect(() => {
    const isOnButton = isStepped && document.activeElement?.closest(".viewer__buttons");
    if (isRead && !isOnButton) list.current?.focus();
  }, [isRead, isStepped]);
  if (failed) return <p className="viewer__state remark--error">{failed}</p>;
  if (!look) return <p className="viewer__state">{t().past.readingOne}</p>;
  const endSearch = () => {
    closeSearch();
    list.current?.focus();
  };
  return (
    <>
      {look.problem && <p className="remark--error">{look.problem}</p>}
      <div className="viewer__feed" data-section="chat">
        {search && <ChatSearch list={list} asked={search} isOurs={isHere} marks="looked" onClose={endSearch} />}
        <LinkedFiles value={base}>
          <PictureSource value={loadPicture}>
            <Feed
              list={list}
              items={look.items}
              folder={project?.path ?? one.folder}
              loadEarlier={look.hasEarlier ? loadEarlier : undefined}
              empty={t().past.nothing}
              dated
            />
          </PictureSource>
        </LinkedFiles>
      </div>
    </>
  );
}

interface Props {
  app: AppState;
  one: SavedSession;
  project: Project | undefined;
  /** Its place in the list, beginning with 0. */
  index: number;
  count: number;
  onStep(index: number): void;
  /** What going on means for this one, in the words of the button. */
  action: string;
  onGoOn(): void;
  /** Without it there is no project that could take the work. */
  onHandOver?(): void;
  onClose(): void;
  /** Closes the list as well. */
  onDone(): void;
}

/** A saved conversation, only to be read. No agent is started for it. */
export function ConversationViewer({ app, one, project, index, count, onStep, onClose, onDone, ...ways }: Props) {
  const words = t().past;
  const [isStepped, setStepped] = useState(false);
  const step = (next: number) => {
    setStepped(true);
    onStep(next);
  };
  return (
    <Modal title={one.title || t().agents.untitled} look="viewer" onClose={onClose}>
      <div className="viewer">
        <ConversationFacts {...{ app, project, one }} />
        <Messages
          key={`${one.env} ${one.provider} ${one.sessionId} ${one.place}`}
          {...{ one, project, isStepped }}
          onLeave={onDone}
        />
        <div className="modal__buttons viewer__buttons">
          <IconButton icon="up" label={words.previous} disabled={index <= 0} onClick={() => step(index - 1)} />
          <IconButton icon="down" label={words.next} disabled={index >= count - 1} onClick={() => step(index + 1)} />
          <span className="viewer__place">{words.place(index + 1, count)}</span>
          {ways.onHandOver && (
            <button type="button" className="button" onClick={ways.onHandOver}>
              {words.handOver}
            </button>
          )}
          <button type="button" className="button button--main" onClick={ways.onGoOn}>
            {ways.action}
          </button>
        </div>
      </div>
    </Modal>
  );
}
