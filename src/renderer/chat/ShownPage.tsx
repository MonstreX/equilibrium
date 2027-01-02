import { newFrameUrl } from "@shared/frame";
import { t } from "@shared/texts";
import type { ChatItem } from "@shared/types";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { bridge, useSettings } from "../state";
import { useTheme } from "../theme";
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

/** What `show_page` shows. Out of sight the page is stopped; its place stays as high as it was. */
export function ShownPage({ item: { input } }: { item: Extract<ChatItem, { type: "tool" }> }) {
  const theme = useTheme();
  const settings = useSettings();
  const { place, isSeen } = useSeen<HTMLDivElement>();
  const [isStopped, setStopped] = useState(false);
  const stop = useCallback(() => setStopped(true), []);
  const page = useMemo(() => pageIn(String(input.html ?? ""), theme, settings), [input.html, theme, settings]);
  const title = typeof input.title === "string" && input.title ? input.title : t().chat.pictures.page;
  return (
    <figure className="shown">
      <figcaption className="shown__words">{title}</figcaption>
      <div className="shown__page" ref={place} style={{ blockSize: pageHeight(input.height) }}>
        {isSeen && !isStopped && <Frame key={page} page={page} title={title} onStop={stop} />}
        {isStopped && (
          <div className="shown__stopped">
            {t().chat.pictures.greedy}
            <button type="button" className="button" onClick={() => setStopped(false)}>
              {t().chat.pictures.startAgain}
            </button>
          </div>
        )}
      </div>
    </figure>
  );
}
