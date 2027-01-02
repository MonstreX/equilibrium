import { newFrameUrl } from "@shared/frame";
import { t } from "@shared/texts";
import type { ChatItem } from "@shared/types";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { IconButton } from "../components/IconButton";
import { bridge, send, useSettings } from "../state";
import { useTheme } from "../theme";
import { LinkedFiles } from "./links";
import { keepKeys } from "./own-keys";
import { pageHeight, pageIn } from "./page-style";
import { useSeen } from "./seen";

interface FrameProps {
  page: string;
  title: string;
  onStop(): void;
  onHeight?(height: number): void;
}

/**
 * The closed frame (ADR-0019). It may run scripts and nothing else: no address, no storage, no windows, no way to this
 * page. It gets its text by one message and is never listened to. Only how high its content is comes from outside of the
 * page, by the preload script; 0 says that there is nothing to see.
 */
export function Frame({ page, title, onStop, onHeight }: FrameProps) {
  const frame = useRef<HTMLIFrameElement>(null);
  const isWritten = useRef(false);
  const [url] = useState(newFrameUrl);
  useEffect(() => (frame.current ? keepKeys(frame.current, onStop) : undefined), [onStop]);
  const tell = useRef(onHeight);
  tell.current = onHeight;
  useEffect(
    () =>
      bridge.on("pageDrawn", (drawn) => {
        if (drawn.url === url) tell.current?.(drawn.height);
      }),
    [url],
  );
  return (
    <iframe
      ref={frame}
      className="shown__frame"
      sandbox="allow-scripts"
      src={url}
      title={title}
      onLoad={({ currentTarget }) => {
        // What the page does to itself later loads it again.
        if (isWritten.current) return;
        isWritten.current = true;
        currentTarget.contentWindow?.postMessage(page, "*");
      }}
    />
  );
}

/** The page of an agent as large as its place, until it does not leave the keys alone. */
export function RunningPage({ html, title, isSeen }: { html: string; title: string; isSeen: boolean }) {
  const theme = useTheme();
  const settings = useSettings();
  const [isStopped, setStopped] = useState(false);
  const stop = useCallback(() => setStopped(true), []);
  const page = useMemo(() => pageIn(html, theme, settings), [html, theme, settings]);
  if (isStopped) {
    return (
      <div className="shown__stopped">
        {t().chat.pictures.greedy}
        <button type="button" className="button" onClick={() => setStopped(false)}>
          {t().chat.pictures.startAgain}
        </button>
      </div>
    );
  }
  return isSeen ? <Frame key={page} page={page} title={title} onStop={stop} /> : null;
}

/** What `show_page` shows. Out of sight the page is stopped; its place stays as high as it was. */
export function ShownPage({ item: { id, input } }: { item: Extract<ChatItem, { type: "tool" }> }) {
  const { place, isSeen } = useSeen<HTMLDivElement>();
  const chatId = useContext(LinkedFiles)?.chatId;
  const title = typeof input.title === "string" && input.title ? input.title : t().chat.pictures.page;
  return (
    <figure className="shown">
      <figcaption className="shown__words">
        {title}
        {chatId && (
          <IconButton icon="external" label={t().chat.pictures.inTab} onClick={() => send("openPage", chatId, id)} />
        )}
      </figcaption>
      <div className="shown__page" ref={place} style={{ blockSize: pageHeight(input.height) }}>
        <RunningPage html={String(input.html ?? "")} title={title} isSeen={isSeen} />
      </div>
    </figure>
  );
}
