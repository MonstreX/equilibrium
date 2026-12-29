import { type ReactNode, type RefObject, useEffect, useId, useRef, useState } from "react";

/** The pointer that only passes over a list opens nothing. */
const SHOW_MS = 350;
/** What the user does with these must not be covered. */
const BUSY = "[data-sorting], .menu:popover-open";

interface Hover<Anchor extends HTMLElement> {
  /** The element the preview stands beside. */
  anchor: RefObject<Anchor | null>;
  id: string;
  seen: boolean;
  show(): void;
  hide(): void;
}

/** Shows something beside an element after the pointer has rested there for a moment, see `HoverPreview`. */
export function useHover<Anchor extends HTMLElement>(): Hover<Anchor> {
  const anchor = useRef<Anchor>(null);
  const id = useId();
  const [seen, setSeen] = useState(false);
  const timer = useRef<number>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const show = () => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setSeen(!document.querySelector(BUSY)), SHOW_MS);
  };
  const hide = () => {
    window.clearTimeout(timer.current);
    setSeen(false);
  };
  return { anchor, id, seen, show, hide };
}

interface Props {
  of: Hover<HTMLElement>;
  className?: string;
  children: ReactNode;
}

/** Only to look at: the pointer goes through it. */
export function HoverPreview({ of: { anchor, id, seen }, className = "preview", children }: Props) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!seen || !anchor.current) return;
    box.current?.showPopover({ source: anchor.current });
    return () => box.current?.hidePopover();
  }, [seen, anchor]);
  return (
    <div className={className} id={id} ref={box} popover="manual">
      {seen && children}
    </div>
  );
}
