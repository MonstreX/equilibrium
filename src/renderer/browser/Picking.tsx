import type { PickedBox, PickView } from "@shared/picked";
import { t } from "@shared/texts";
import type { BrowserTab, ChatTab } from "@shared/types";
import { type CSSProperties, type FormEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import { showTab } from "../active";
import { chatOf } from "../chat/last-shown";
import { draftOf, setDraft } from "../chat/store";
import { newestOnly } from "../newest";
import { ask, bridge, send, showError, useView } from "../state";
import { nextNumber, withPicked } from "./picked-text";

/** As many as one message takes. */
const MOST_PICTURES = 20;

/** An element that has been taken, with its number in the message. */
interface Pin {
  number: number;
  element: number;
  /** `null` while it is out of the page. */
  box: PickedBox | null;
}

export interface Picker {
  view: PickView | null;
  /** The chat that gets the elements, and how many it has got. */
  chat: ChatTab | null;
  count: number;
  toggle(): void;
  end(): void;
  show(view: PickView): void;
  took(): void;
}

async function withoutChat(projectId: string): Promise<void> {
  const { noChat, noChatText, newChat } = t().picking;
  if (!(await ask({ title: noChat, text: noChatText, action: newChat }))) return;
  useView.setState({ session: { page: "new", projectId } });
}

/** The choice of elements in the page of a tab. It ends as soon as another page is there or an agent needs it. */
export function usePicker({ id, projectId }: BrowserTab, url: string, able: boolean): Picker {
  const [begun, setBegun] = useState<{ url: string; view: PickView } | null>(null);
  const [chatId, setChatId] = useState("");
  const [count, setCount] = useState(0);
  const chat = useView(({ app }) => app?.tabs.find((tab): tab is ChatTab => tab.id === chatId && tab.kind === "chat"));
  const now = useRef({ url, able });
  now.current = { url, able };
  const isOn = begun !== null;
  const mayStay = able && begun?.url === url && chat !== undefined;
  useEffect(() => {
    if (isOn && !mayStay) setBegun(null);
  }, [isOn, mayStay]);
  useEffect(() => {
    if (isOn) return () => send("browserPickEnd", id);
  }, [isOn, id]);
  const begin = async () => {
    const { app } = useView.getState();
    const target = app && chatOf(app, projectId);
    if (!target) return withoutChat(projectId);
    const view = await bridge.invoke("browserPick", id);
    // Meanwhile an agent may have come, or another page.
    if (!now.current.able || now.current.url !== url) return send("browserPickEnd", id);
    setChatId(target.id);
    setCount(0);
    setBegun({ url, view });
  };
  return {
    ...{ view: mayStay ? (begun?.view ?? null) : null, chat: chat ?? null, count },
    toggle: () => (isOn ? setBegun(null) : void begin().catch(showError)),
    end: () => setBegun(null),
    show: (view) => setBegun((before) => before && { ...before, view }),
    took: () => setCount((before) => before + 1),
  };
}

/** In the place of the address while elements are being chosen. */
export function PickingBar({ picker: { chat, count } }: { picker: Picker }) {
  const { picking } = t();
  return (
    <p className="browser__picking">
      <span role="status">{count > 0 && chat ? picking.added(count, chat.title) : picking.hint}</span>
      {count > 0 && chat && (
        <button type="button" className="button" onClick={() => showTab(chat)}>
          {picking.toChat}
        </button>
      )}
    </p>
  );
}

/** Where something stands over the picture, whose size on the screen does not matter. */
function placeOf({ x, y, width, height }: PickedBox, view: PickView): CSSProperties {
  const part = (value: number, whole: number) => `${(value / whole) * 100}%`;
  return {
    ...{ "--x": part(x, view.width), "--y": part(y, view.height) },
    ...{ "--width": part(width, view.width), "--height": part(height, view.height) },
  } as CSSProperties;
}

interface NoteProps {
  box: PickedBox;
  view: PickView;
  onAdd(note: string): void;
  onClose(): void;
}

function Note({ box, view, onAdd, onClose }: NoteProps) {
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => field.current?.focus(), []);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onAdd(field.current?.value ?? "");
  };
  const { picking, words } = t();
  return (
    <form className="picking__note" noValidate style={placeOf(box, view)} onSubmit={submit}>
      <input ref={field} className="field" aria-label={picking.wish} placeholder={picking.wish} autoComplete="off" />
      <div className="picking__buttons">
        <button type="button" className="button" onClick={onClose}>
          {words.cancel}
        </button>
        <button type="submit" className="button button--main">
          {words.add}
        </button>
      </div>
    </form>
  );
}

/** Puts an element into the field of the chat and returns its number there. */
async function addTo(chatId: string, tabId: string, element: number, note: string): Promise<number> {
  if (draftOf(chatId).images.length >= MOST_PICTURES) throw new Error(t().picking.tooMany(MOST_PICTURES));
  const picked = await bridge.invoke("browserPickTake", tabId, element);
  const { text, images } = draftOf(chatId);
  const number = nextNumber(text);
  setDraft(chatId, { text: withPicked(text, number, picked, note), images: [...images, picked.image] });
  return number;
}

interface LayerProps {
  tabId: string;
  chatId: string;
  view: PickView;
  picker: Picker;
}

/** What is under the pointer, and the picture after the wheel: questions that come faster than their answers. */
function useQuestions(
  { tabId, picker }: LayerProps,
  show: (box: PickedBox | null) => void,
  moved: (to: PickView) => void,
) {
  const latest = useRef({ picker, show, moved });
  latest.current = { picker, show, moved };
  const turned = useRef({ right: 0, down: 0 });
  const [questions] = useState(() => ({
    hover: newestOnly<{ x: number; y: number }>(async ({ x, y }) =>
      latest.current.show(await bridge.invoke("browserPickAt", tabId, x, y)),
    ),
    scroll: newestOnly<{ x: number; y: number }>(async ({ x, y }) => {
      const { right, down } = turned.current;
      turned.current = { right: 0, down: 0 };
      if (right || down) latest.current.moved(await bridge.invoke("browserPickScroll", tabId, x, y, right, down));
    }),
  }));
  return { ...questions, turned };
}

/** The page standing still, with the elements that are chosen. Everything here is drawn by the app, not by the page. */
export function PickingLayer(props: LayerProps) {
  const { tabId, chatId, view, picker } = props;
  const [hovered, setHovered] = useState<PickedBox | null>(null);
  const [chosen, setChosen] = useState<PickedBox | null>(null);
  const [pins, setPins] = useState<Pin[]>([]);
  const layer = useRef<HTMLDivElement>(null);
  useEffect(() => layer.current?.focus(), []);
  const moved = (to: PickView) => {
    setHovered(null);
    setPins((all) =>
      all.map((pin) => ({ ...pin, box: to.places.find(({ element }) => element === pin.element) ?? null })),
    );
    picker.show(to);
  };
  const { hover, scroll, turned } = useQuestions(props, setHovered, moved);
  const pointOf = ({
    clientX,
    clientY,
    currentTarget,
  }: {
    clientX: number;
    clientY: number;
    currentTarget: Element;
  }) => {
    const { left, top, width, height } = currentTarget.getBoundingClientRect();
    const inside = (value: number, whole: number) => Math.min(whole, Math.max(0, value * whole));
    return { x: inside((clientX - left) / width, view.width), y: inside((clientY - top) / height, view.height) };
  };
  const close = () => {
    setChosen(null);
    layer.current?.focus();
  };
  const choose = (event: PointerEvent<HTMLElement>) => {
    if (chosen || event.button !== 0) return;
    const { x, y } = pointOf(event);
    bridge.invoke("browserPickAt", tabId, x, y).then(setChosen, showError);
  };
  const add = (box: PickedBox, note: string) => {
    close();
    addTo(chatId, tabId, box.element, note).then((number) => {
      // After the message has been sent the numbers begin anew.
      setPins((all) => [...all.filter((pin) => pin.number < number), { number, element: box.element, box }]);
      picker.took();
    }, showError);
  };
  const leave = useRef<() => void>(undefined);
  leave.current = chosen ? close : picker.end;
  useEffect(() => {
    // Also while the focus is still on the button that has begun it, but not in a chat: there the key stops the agent.
    const browser = layer.current?.closest<HTMLElement>(".browser");
    const pressed = ({ key }: KeyboardEvent) => {
      if (key === "Escape") leave.current?.();
    };
    browser?.addEventListener("keydown", pressed);
    return () => browser?.removeEventListener("keydown", pressed);
  }, []);
  const shown = chosen ?? hovered;
  const sizes = { "--ratio": view.width / view.height, "--most": `${view.width * view.scale}px` } as CSSProperties;
  return (
    <div ref={layer} className="picking" tabIndex={-1}>
      <div className="picking__page" style={sizes}>
        <img
          className="picking__picture"
          src={`data:image/png;base64,${view.picture}`}
          alt={t().picking.picture}
          draggable={false}
          onPointerMove={(event) => !chosen && hover(pointOf(event))}
          onPointerLeave={() => setHovered(null)}
          onPointerUp={choose}
          onWheel={(event) => {
            if (chosen) return;
            turned.current.right += event.deltaX;
            turned.current.down += event.deltaY;
            scroll(pointOf(event));
          }}
        />
        {shown && (
          <div className="picking__frame" style={placeOf(shown, view)}>
            <span className={`picking__name${shown.y < 24 ? " picking__name--below" : ""}`}>
              {shown.name} · {shown.width}×{shown.height}
            </span>
          </div>
        )}
        {pins.map(
          ({ number, box }) =>
            box && (
              <span key={number} className="picking__pin" style={placeOf(box, view)}>
                {number}
              </span>
            ),
        )}
        {chosen && <Note box={chosen} view={view} onAdd={(note) => add(chosen, note)} onClose={close} />}
      </div>
    </div>
  );
}
