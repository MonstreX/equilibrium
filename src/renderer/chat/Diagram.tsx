import { t } from "@shared/texts";
import { type ReactNode, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Modal } from "../components/Dialogs";
import { IconButton } from "../components/IconButton";
import { useSettings } from "../state";
import { useTheme } from "../theme";
import { diagramPage, MOST_SIGNS } from "./diagram-page";
import { Frame } from "./ShownPage";
import { useSeen } from "./seen";

/** Until the drawing tells its own. */
const FIRST_HEIGHT = 160;
const MOST_HEIGHT = 2000;
/** With a hard disk that has other work to do. */
const PATIENCE_MS = 10_000;
/** So near to its end the conversation is read there. */
const NEAR_END = 40;

type Failure = "mistake" | "late" | "long";

/** The library is large, so it is read only when the first diagram is wanted. */
let library: Promise<string> | undefined;
function loadLibrary(): Promise<string> {
  library ??= import("mermaid/dist/mermaid.min.js?raw").then((text) => text.default);
  return library;
}

function useLibrary(isWanted: boolean): string | undefined {
  const [text, setText] = useState<string>();
  useEffect(() => {
    if (isWanted && !text) loadLibrary().then(setText, () => undefined);
  }, [isWanted, text]);
  return text;
}

/** Whatever changes the height of this part of a conversation: who reads its end stays there. */
function useEndKept(part: RefObject<Element | null>): void {
  const { followAnswer } = useSettings();
  useEffect(() => {
    const element = part.current;
    const list = element?.closest(".chat__items");
    if (!element || !list || !followAnswer) return;
    let height = element.clientHeight;
    const observer = new ResizeObserver(() => {
      const more = Math.max(0, element.clientHeight - height);
      height = element.clientHeight;
      if (list.scrollHeight - list.scrollTop - list.clientHeight - more >= NEAR_END) return;
      list.scrollTo({ top: list.scrollHeight });
      // The own event comes later. Until then a list that became shorter looks as if the user had scrolled away.
      list.dispatchEvent(new Event("scroll"));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [part, followAnswer]);
}

interface DrawingProps {
  code: string;
  onFailure(failure: Failure): void;
}

/** Runs only in sight, as the pages of agents do; its place stays as high as it was. */
function Drawing({ code, onFailure }: DrawingProps) {
  const theme = useTheme();
  const settings = useSettings();
  const { place, isSeen } = useSeen<HTMLDivElement>();
  const [height, setHeight] = useState(FIRST_HEIGHT);
  const isDrawn = useRef(false);
  const text = useLibrary(isSeen);
  const page = useMemo(
    () => (text ? diagramPage(text, code, theme, settings, false) : undefined),
    [text, code, theme, settings],
  );
  const tell = useRef(onFailure);
  tell.current = onFailure;
  useEffect(() => {
    if (!isSeen || isDrawn.current) return;
    const late = setTimeout(() => isDrawn.current || tell.current("late"), PATIENCE_MS);
    return () => clearTimeout(late);
  }, [isSeen]);
  const stop = useCallback(() => tell.current("late"), []);
  const drawn = (wanted: number) => {
    if (wanted === 0) return onFailure("mistake");
    isDrawn.current = true;
    setHeight(Math.min(MOST_HEIGHT, wanted));
  };
  return (
    <div className="diagram__drawing" ref={place} style={{ blockSize: height }}>
      {isSeen && page && <Frame key={page} page={page} title={t().chat.diagram.name} onStop={stop} onHeight={drawn} />}
    </div>
  );
}

function LargeDiagram({ code, onClose }: { code: string; onClose(): void }) {
  const theme = useTheme();
  const settings = useSettings();
  const text = useLibrary(true);
  const page = useMemo(
    () => (text ? diagramPage(text, code, theme, settings, true) : undefined),
    [text, code, theme, settings],
  );
  return (
    <Modal title={t().chat.diagram.name} look="picture" onClose={onClose}>
      <div className="diagram__large">
        {page && <Frame key={page} page={page} title={t().chat.diagram.name} onStop={onClose} />}
      </div>
    </Modal>
  );
}

interface Props {
  code: string;
  /** The block of code, with one more button. */
  plain(more?: ReactNode): ReactNode;
  copy: ReactNode;
}

/** A diagram written as code in an answer (ADR-0020). Whatever cannot be drawn is shown as the code it is. */
export function Diagram(props: Props) {
  const part = useRef<HTMLDivElement>(null);
  useEndKept(part);
  return (
    <div className="diagram" ref={part}>
      <DiagramOrCode {...props} />
    </div>
  );
}

function DiagramOrCode({ code, plain, copy }: Props) {
  const [failure, setFailure] = useState<Failure | null>(code.length > MOST_SIGNS ? "long" : null);
  const [asCode, setAsCode] = useState(false);
  const [isLarge, setLarge] = useState(false);
  const words = t().chat.diagram;
  if (failure) {
    return (
      <>
        {plain()}
        <p className="diagram__failure">{words.failures[failure]}</p>
      </>
    );
  }
  const change = (
    <IconButton
      icon={asCode ? "eye" : "code"}
      label={asCode ? words.asDrawing : words.asCode}
      onClick={() => setAsCode(!asCode)}
    />
  );
  if (asCode) return plain(change);
  return (
    <figure className="code diagram__figure" aria-label={words.name}>
      <div className="code__bar">
        <span>mermaid</span>
        <span className="code__buttons">
          {change}
          <IconButton icon="enlarge" label={t().chat.pictures.enlarge} onClick={() => setLarge(true)} />
          {copy}
        </span>
      </div>
      <Drawing code={code} onFailure={setFailure} />
      {isLarge && <LargeDiagram code={code} onClose={() => setLarge(false)} />}
    </figure>
  );
}
