import { namedPictures, type PictureAsk, pictureFile } from "@shared/pictures";
import { t } from "@shared/texts";
import type { ChatImage, ChatItem } from "@shared/types";
import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
import { Modal } from "../components/Dialogs";
import { markable } from "../marks/flatten";
import { MarkDialog } from "../marks/MarkDialog";
import { bridge, showError } from "../state";
import { useSeen } from "./seen";

/** Where the pictures of a conversation come from; `null` is one that is not there any more. */
export type LoadPicture = (ask: PictureAsk) => Promise<string | null>;
export const PictureSource = createContext<LoadPicture | null>(null);
/** Takes a picture with marks into the field of the chat; `null` where there is no field. */
export const PictureTaker = createContext<((image: ChatImage) => void) | null>(null);
/** The item whose text names a picture. */
export const PictureOwner = createContext<string | null>(null);

interface ShownProps {
  /** A data URL. */
  src: string;
  /** What it shows. */
  name: string;
  /** `small`: one of several beside an action. */
  look: "small" | "attached" | "wide";
}

/** A picture in the chat; a click shows it as large as the window. */
export function Picture({ src, name, look }: ShownProps) {
  const [isLarge, setLarge] = useState(false);
  const [marking, setMarking] = useState<ChatImage | null>(null);
  const take = useContext(PictureTaker);
  const own = isLarge && take ? markable(src) : null;
  const words = name || t().chat.image;
  return (
    <>
      <button
        type="button"
        className={`picture picture--${look}`}
        title={t().chat.pictures.enlarge}
        onClick={() => setLarge(true)}
      >
        <img className={look === "attached" ? "pictures__image" : "picture__image"} src={src} alt={words} />
      </button>
      {isLarge && (
        <Modal title={words} look="picture" onClose={() => setLarge(false)}>
          <img className="picture__large" src={src} alt={words} />
          {own && (
            <div className="modal__buttons">
              <button
                type="button"
                className="button"
                onClick={() => {
                  setLarge(false);
                  setMarking(own);
                }}
              >
                {t().marks.mark}
              </button>
            </div>
          )}
        </Modal>
      )}
      {marking && take && (
        <MarkDialog
          picture={marking}
          onDone={(marked) => {
            setMarking(null);
            take(marked);
          }}
          onClose={() => setMarking(null)}
        />
      )}
    </>
  );
}

interface AskedProps {
  ask: PictureAsk;
  name: string;
  look: "small" | "wide";
}

/** It is fetched when it comes into view: a long conversation may have hundreds. */
function AskedPicture({ ask, name, look }: AskedProps) {
  const load = useContext(PictureSource);
  const { place, isSeen } = useSeen<HTMLSpanElement>();
  const [src, setSrc] = useState<string | null>();
  /** Why it could not be asked for, for example without a connection to the server. */
  const [failure, setFailure] = useState<string>();
  const key = JSON.stringify(ask);
  const isWanted = isSeen && src === undefined && failure === undefined;
  useEffect(() => {
    if (!isWanted || !load) return;
    let isCurrent = true;
    load(JSON.parse(key)).then(
      (found) => isCurrent && setSrc(found),
      (error: Error) => isCurrent && setFailure(error.message),
    );
    return () => {
      isCurrent = false;
    };
  }, [isWanted, load, key]);
  if (src) return <Picture {...{ src, name, look }} />;
  if (src === null)
    return (
      <span className="picture-gone" title={t().chat.pictures.gone}>
        [{name || t().chat.image}]
      </span>
    );
  if (failure !== undefined)
    return (
      <button type="button" className="button picture-load" title={failure} onClick={() => setFailure(undefined)}>
        {t().chat.pictures.again(name || t().chat.image)}
      </button>
    );
  return <span ref={place} className={`picture picture--${look} picture--awaited`} />;
}

/** A picture of the web tells its server that the chat is being read, so it is loaded only by a click. */
function WebPicture({ url, name }: { url: string; name: string }) {
  const [src, setSrc] = useState<string>();
  const [loads, setLoads] = useState(false);
  if (src) return <Picture src={src} name={name} look="wide" />;
  const load = () => {
    setLoads(true);
    bridge
      .invoke("webPicture", url)
      .then(setSrc, showError)
      .finally(() => setLoads(false));
  };
  return (
    <button type="button" className="button picture-load" title={url} disabled={loads} onClick={load}>
      {t().chat.pictures.load(name || t().chat.image, new URL(url).host)}
    </button>
  );
}

const isWeb = (url: string) => /^https?:/i.test(url) && URL.canParse(url);

/** A picture in the text of an answer. Where nobody can fetch it, only its words are shown. */
export function PictureInText({ src = "", name = "" }: { src?: string; name?: string }) {
  const load = useContext(PictureSource);
  const item = useContext(PictureOwner);
  const path = pictureFile(src);
  if (load && item && isWeb(src)) return <WebPicture url={src} name={name} />;
  if (load && item && path) return <AskedPicture ask={{ item, path }} name={name} look="wide" />;
  return <span title={src}>[{name || t().chat.image}]</span>;
}

type ToolItem = Extract<ChatItem, { type: "tool" }>;

/** The pictures an action has given back, or the one it has looked at. */
export function asksOf(item: ToolItem): PictureAsk[] {
  const given = Array.from({ length: item.pictures ?? 0 }, (_, index) => ({ item: item.id, index }));
  return [...given, ...namedPictures(item).map((path) => ({ item: item.id, path }))];
}

/** An action with its pictures below it, also while it is folded. */
export function WithPictures({ item, name, children }: { item: ToolItem; name: string; children: ReactNode }) {
  const asks = asksOf(item);
  if (asks.length === 0) return children;
  return (
    <div className="with-pictures">
      {children}
      <div className="with-pictures__list">
        {asks.map((ask) => (
          <AskedPicture key={JSON.stringify(ask)} ask={ask} name={name} look="small" />
        ))}
      </div>
    </div>
  );
}

/** What `show_picture` shows. */
export function ShownPicture({ item }: { item: ToolItem }) {
  const { path, caption } = item.input;
  const words = typeof caption === "string" ? caption : "";
  return (
    <figure className="shown">
      <AskedPicture ask={{ item: item.id, path: String(path) }} name={words || String(path)} look="wide" />
      {words && <figcaption className="shown__words">{words}</figcaption>}
    </figure>
  );
}
