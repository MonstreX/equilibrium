import { t } from "@shared/texts";
import { type ReactNode, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Modal } from "../components/Dialogs";
import { IconButton } from "../components/IconButton";
import { closedIn, diagramPage, MOST_SIGNS } from "./diagram-page";
import { usePageLook } from "./page-style";
import { Frame } from "./ShownPage";
import { KeepEnd, useSeen } from "./seen";

/** Until the drawing tells its own. */
const FIRST_HEIGHT = 160;
const MOST_HEIGHT = 2000;
/** With a hard disk that has other work to do. */
const PATIENCE_MS = 10_000;

type Failure = "mistake" | "late" | "long";

/** The library is large, so it is read only when the first diagram is wanted. */
let library: Promise<string> | undefined;
function loadLibrary(): Promise<string> {
  library ??= import("mermaid/dist/mermaid.min.js?raw").then((text) => closedIn(text.default));
  return library;
}

function useLibrary(isWanted: boolean): string | undefined {
  const [text, setText] = useState<string>();
  useEffect(() => {
    if (isWanted && !text) loadLibrary().then(setText, () => undefined);
  }, [isWanted, text]);
  return text;
}

/** Who reads the end of the conversation stays there when this part of it gets another height with `look`. */
function useEndKept(look: string): void {
  const keepEnd = useContext(KeepEnd);
  const before = useRef(look);
  // Before anything else is added below: later nobody could tell this from a user who has scrolled away.
  useLayoutEffect(() => {
    if (before.current === look) return;
    before.current = look;
    keepEnd();
  }, [look, keepEnd]);
}

interface DrawingProps {
  code: string;
  onFailure(failure: Failure): void;
}

/** Runs only in sight, as the pages of agents do; its place stays as high as it was. */
function Drawing({ code, onFailure }: DrawingProps) {
  const { theme, settings } = usePageLook();
  const { place, isSeen } = useSeen<HTMLDivElement>();
  const [height, setHeight] = useState(FIRST_HEIGHT);
  useEndKept(String(height));
  const isDrawn = useRef(false);
  const text = useLibrary(isSeen);
  const page = useMemo(
    () => (isSeen && text ? diagramPage(text, code, theme, settings, false) : undefined),
    [isSeen, text, code, theme, settings],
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
      {page && <Frame key={page} page={page} title={t().chat.diagram.name} onStop={stop} onHeight={drawn} />}
    </div>
  );
}

function LargeDiagram({ code, onClose }: { code: string; onClose(): void }) {
  const { theme, settings } = usePageLook();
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
  return (
    <div className="diagram">
      <DiagramOrCode {...props} />
    </div>
  );
}

function DiagramOrCode({ code, plain, copy }: Props) {
  const [failure, setFailure] = useState<Failure | null>(code.length > MOST_SIGNS ? "long" : null);
  const [asCode, setAsCode] = useState(false);
  const [isLarge, setLarge] = useState(false);
  useEndKept(`${failure} ${asCode}`);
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
