import { t } from "@shared/texts";
import type { ChatImage } from "@shared/types";
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { Modal } from "../components/Dialogs";
import { IconButton } from "../components/IconButton";
import type { IconName } from "../icons/Icon";
import { ask, showError } from "../state";
import { addressOf, flatten } from "./flatten";
import {
  COLOURS,
  type Colour,
  drawnTo,
  isDrawn,
  type Mark,
  type Marks,
  NO_MARKS,
  nextNumber,
  type Point,
  pathOf,
  put,
  redo,
  shownScale,
  TOOLS,
  type Tool,
  undo,
} from "./shapes";

const SIGNS: Record<Tool, IconName> = {
  ...{ arrow: "arrow", frame: "frame", pen: "edit" },
  ...{ text: "letter", number: "number" },
};

/** What was drawn on a picture that stands in a field: it can be changed until the message is sent. */
const drawn = new WeakMap<ChatImage, { original: ChatImage; marks: Marks }>();

/** Everything by attributes: the drawing is also made into a picture, where the styles of the app do not reach. */
function Drawn({ mark, unit }: { mark: Mark; unit: number }) {
  const { tool, points, text } = mark;
  const colour = COLOURS[mark.colour];
  const [first] = points;
  const line = {
    fill: "none",
    stroke: colour,
    strokeWidth: 4 * unit,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };
  if (tool === "frame") {
    const last = points.at(-1) ?? first;
    const place = { x: Math.min(first.x, last.x), y: Math.min(first.y, last.y) };
    const size = { width: Math.abs(last.x - first.x), height: Math.abs(last.y - first.y) };
    return <rect {...line} {...place} {...size} rx={4 * unit} />;
  }
  if (tool === "text") {
    const edge = { stroke: "#fff", strokeWidth: 4 * unit, strokeLinejoin: "round", paintOrder: "stroke" } as const;
    return (
      <text x={first.x} y={first.y} fontSize={18 * unit} fontWeight={700} fill={colour} {...edge}>
        {text}
      </text>
    );
  }
  if (tool === "number") {
    const letters = { textAnchor: "middle", fontSize: 15 * unit, fontWeight: 700, fill: "#fff" } as const;
    return (
      <g>
        <circle cx={first.x} cy={first.y} r={13 * unit} fill={colour} stroke="#fff" strokeWidth={2 * unit} />
        <text x={first.x} y={first.y + 5 * unit} {...letters}>
          {text}
        </text>
      </g>
    );
  }
  return <path {...line} d={pathOf(mark, unit)} />;
}

interface ToolsProps {
  tool: Tool;
  colour: Colour;
  marks: Marks;
  onTool(tool: Tool): void;
  onColour(colour: Colour): void;
  onMarks(change: (marks: Marks) => Marks): void;
  /** Nothing while the picture is being made: each time would give another one. */
  onDone?(): void;
}

function Tools({ tool, colour, marks, onTool, onColour, onMarks, onDone }: ToolsProps) {
  const words = t().marks;
  return (
    <div className="marks__tools" role="toolbar" aria-label={words.tools}>
      {TOOLS.map((one) => (
        <IconButton
          key={one}
          icon={SIGNS[one]}
          label={words.names[one]}
          aria-pressed={one === tool}
          onClick={() => onTool(one)}
        />
      ))}
      <span className="marks__gap" />
      {(Object.keys(COLOURS) as Colour[]).map((one) => (
        <button
          key={one}
          type="button"
          className="marks__colour"
          style={{ "--mark": COLOURS[one] } as CSSProperties}
          title={words.colours[one]}
          aria-label={words.colours[one]}
          aria-pressed={one === colour}
          onClick={() => onColour(one)}
        />
      ))}
      <span className="marks__gap" />
      <IconButton
        icon="undo"
        label={words.undo}
        title={words.undoKeys}
        disabled={!marks.done.length}
        onClick={() => onMarks(undo)}
      />
      <IconButton
        icon="redo"
        label={words.redo}
        title={words.redoKeys}
        disabled={!marks.undone.length}
        onClick={() => onMarks(redo)}
      />
      <span className="marks__gap" />
      <button type="button" className="button button--main" disabled={!onDone} onClick={onDone}>
        {words.done}
      </button>
    </div>
  );
}

interface WordsProps {
  at: Point;
  size: { width: number; height: number };
  onEnd(text: string): void;
}

/** The text of a mark, at its place over the picture. */
function Words({ at, size, onEnd }: WordsProps) {
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => field.current?.focus(), []);
  const place = {
    "--x": `${(at.x / size.width) * 100}%`,
    "--y": `${(at.y / size.height) * 100}%`,
  } as CSSProperties;
  /** The field also loses the focus by going away. */
  const isOver = useRef(false);
  const end = (text: string) => {
    if (isOver.current) return;
    isOver.current = true;
    onEnd(text);
  };
  const pressed = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" && event.key !== "Escape") return;
    // Otherwise the whole window would close.
    event.preventDefault();
    event.stopPropagation();
    end(event.key === "Enter" ? event.currentTarget.value.trim() : "");
  };
  const { words } = t().marks;
  return (
    <input
      ref={field}
      className="field marks__words"
      style={place}
      aria-label={words}
      placeholder={words}
      onKeyDown={pressed}
      onBlur={(event) => end(event.currentTarget.value.trim())}
    />
  );
}

interface CanvasProps {
  picture: ChatImage;
  size: { width: number; height: number };
  scale: number;
  tool: Tool;
  colour: Colour;
  marks: Marks;
  drawing: RefObject<SVGSVGElement | null>;
  onMark(mark: Mark): void;
}

function Canvas({ picture, size, scale, tool, colour, marks, drawing, onMark }: CanvasProps) {
  const [current, setCurrent] = useState<Mark | null>(null);
  const [words, setWords] = useState<Point | null>(null);
  const unit = 1 / scale;
  const pointOf = ({ clientX, clientY, currentTarget }: PointerEvent<SVGSVGElement>): Point => {
    const { left, top, width } = currentTarget.getBoundingClientRect();
    const dots = size.width / width;
    return { x: (clientX - left) * dots, y: (clientY - top) * dots };
  };
  const begin = (event: PointerEvent<SVGSVGElement>) => {
    // The field for words takes what was typed when it loses the focus.
    if (event.button !== 0 || words) return;
    const point = pointOf(event);
    const id = crypto.randomUUID();
    if (tool === "text") {
      // The press itself would take the focus away from the field at once.
      event.preventDefault();
      setWords(point);
    } else if (tool === "number") onMark({ id, tool, colour, points: [point], text: nextNumber(marks) });
    else {
      event.currentTarget.setPointerCapture(event.pointerId);
      setCurrent({ id, tool, colour, points: [point, point] });
    }
  };
  const end = () => {
    if (current && isDrawn(current, unit)) onMark(current);
    setCurrent(null);
  };
  const shown = current ? [...marks.done, current] : marks.done;
  return (
    <div className="marks__picture" style={{ inlineSize: `${size.width * scale}px` }}>
      <img src={addressOf(picture)} alt={t().marks.picture} draggable={false} />
      <svg
        ref={drawing}
        xmlns="http://www.w3.org/2000/svg"
        viewBox={`0 0 ${size.width} ${size.height}`}
        fontFamily="Segoe UI, sans-serif"
        role="img"
        aria-label={t().marks.count(marks.done.length)}
        onPointerDown={begin}
        onPointerMove={(event) => current && setCurrent(drawnTo(current, pointOf(event)))}
        onPointerUp={end}
        onPointerCancel={end}
        onMouseDown={(event) => tool === "text" && event.preventDefault()}
      >
        {shown.map((mark) => (
          <Drawn key={mark.id} mark={mark} unit={unit} />
        ))}
      </svg>
      {words && (
        <Words
          at={words}
          size={size}
          onEnd={(text) => {
            setWords(null);
            if (text) onMark({ id: crypto.randomUUID(), tool: "text", colour, points: [words], text });
          }}
        />
      )}
    </div>
  );
}

interface Props {
  picture: ChatImage;
  onDone(marked: ChatImage): void;
  onClose(): void;
}

/** Draws on a picture. The picture itself stays as it is: the marks make another one. */
export function MarkDialog({ picture, onDone, onClose }: Props) {
  const before = drawn.get(picture);
  const original = before?.original ?? picture;
  const begun = before?.marks ?? NO_MARKS;
  const [marks, setMarks] = useState(begun);
  const [tool, setTool] = useState<Tool>("arrow");
  const [colour, setColour] = useState<Colour>("red");
  const [shown, setShown] = useState<{ size: { width: number; height: number }; scale: number } | null>(null);
  const [isMaking, setMaking] = useState(false);
  const drawing = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const image = new Image();
    image.src = addressOf(original);
    image.decode().then(() => {
      const size = { width: image.naturalWidth, height: image.naturalHeight };
      const room = { width: window.innerWidth * 0.9, height: window.innerHeight * 0.75 };
      setShown({ size, scale: shownScale(size, room) });
    }, showError);
  }, [original]);
  const close = async () => {
    const { dropTitle, dropText, drop } = t().marks;
    if (marks.done !== begun.done && !(await ask({ title: dropTitle, text: dropText, action: drop }))) return;
    onClose();
  };
  const finish = async () => {
    if (!drawing.current || !shown) return;
    if (marks.done.length === 0) return onDone(original);
    setMaking(true);
    const marked = await flatten(original, drawing.current, shown.scale).finally(() => setMaking(false));
    drawn.set(marked, { original, marks });
    onDone(marked);
  };
  const pressed = (event: KeyboardEvent) => {
    // A field of the chat around this window must not hear of it.
    event.stopPropagation();
    const isField = event.target instanceof HTMLInputElement;
    if (!event.ctrlKey || event.altKey || event.metaKey || isField) return;
    const isBack = event.code === "KeyZ" && !event.shiftKey;
    const isAgain = event.code === "KeyY" || (event.code === "KeyZ" && event.shiftKey);
    if (!isBack && !isAgain) return;
    event.preventDefault();
    setMarks(isBack ? undo : redo);
  };
  return (
    <Modal title={t().marks.title} look="marks" onClose={() => void close().catch(showError)}>
      <section className="marks" aria-label={t().marks.title} onKeyDown={pressed}>
        <Tools
          {...{ tool, colour, marks }}
          onTool={setTool}
          onColour={setColour}
          onMarks={setMarks}
          onDone={isMaking ? undefined : () => void finish().catch(showError)}
        />
        {shown && (
          <Canvas
            {...{ picture: original, tool, colour, marks, drawing, ...shown }}
            onMark={(mark) => setMarks((all) => put(all, mark))}
          />
        )}
      </section>
    </Modal>
  );
}
