import {
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";

/** The pointer that only passes over the panel opens nothing, and may leave it for a moment. */
const OPEN_MS = 150;
const CLOSE_MS = 300;
/** As long as the movement in `layout.css`. */
const MOVE_MS = 260;

/** While it is closing, the panel still lies over its neighbours. */
type Stage = "closed" | "open" | "closing";

/** What the user does in the panel or with the panel must not go with it. Questions asked from it stand outside of it. */
const isBusy = (panel: HTMLElement) =>
  panel.matches("[data-sort]") ||
  panel.querySelector(".menu:popover-open, [data-sorting]") !== null ||
  document.querySelector("dialog[open]") !== null;

interface Opening<Panel extends HTMLElement> {
  panel: RefObject<Panel | null>;
  stage: Stage;
  /** Without waiting, and not open again before the pointer has left the panel. */
  close(): void;
  /** For the panel. */
  handlers: {
    onPointerEnter(event: PointerEvent): void;
    onPointerLeave(): void;
    onPointerDown(): void;
    onFocus(event: FocusEvent): void;
    onBlur(): void;
    onKeyDown(event: KeyboardEvent): void;
  };
}

/** A narrow panel opens over its neighbours while the pointer or the focus of the keys is in it. */
export function useOpening<Panel extends HTMLElement>(isNarrow: boolean): Opening<Panel> {
  const panel = useRef<Panel>(null);
  const [stage, setStage] = useState<Stage>("closed");
  const timer = useRef<number>(undefined);
  const isRefused = useRef(false);
  /** The user goes through it with the keys, so it stays as long as the focus does. */
  const byKeys = useRef(false);
  // The wide panel leaves nothing behind for the next time it is narrow.
  useEffect(() => {
    if (isNarrow) return () => window.clearTimeout(timer.current);
    isRefused.current = false;
    byKeys.current = false;
    setStage("closed");
  }, [isNarrow]);

  const later = (run: () => void, time: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(run, time);
  };
  const shut = () => {
    byKeys.current = false;
    // The wide panel goes the same way when it becomes narrow.
    setStage((now) => (now === "closed" && isNarrow ? now : "closing"));
    later(() => setStage("closed"), MOVE_MS);
  };
  const isHeld = () => {
    const own = panel.current;
    return own && (own.matches(":hover") || isBusy(own) || (byKeys.current && own.matches(":focus-within")));
  };
  const leave = () => later(() => (isHeld() ? leave() : shut()), CLOSE_MS);
  const close = () => {
    isRefused.current = panel.current?.matches(":hover") ?? false;
    shut();
  };
  const handlers: Opening<Panel>["handlers"] = {
    onPointerEnter: ({ pointerType }) => {
      // A finger has no way to leave the panel again.
      if (pointerType !== "touch" && !isRefused.current) later(() => setStage("open"), OPEN_MS);
    },
    onPointerLeave: () => {
      isRefused.current = false;
      leave();
    },
    onPointerDown: () => {
      byKeys.current = false;
    },
    onFocus: ({ target }) => {
      if (!target.matches(":focus-visible")) return;
      byKeys.current = true;
      if (stage === "open") return;
      window.clearTimeout(timer.current);
      setStage("open");
    },
    onBlur: leave,
    onKeyDown: ({ key }) => {
      if (key === "Escape" && panel.current && !isBusy(panel.current)) close();
    },
  };
  return { panel, stage: isNarrow ? stage : "closed", close, handlers };
}
