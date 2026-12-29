import { type PointerEvent, useState } from "react";
import { changeSettings } from "../state";

interface Props {
  /** The setting that keeps the width. */
  name: "leftWidth" | "rightWidth";
  max: number;
  /** Side of the panel the handle is on. */
  side: "left" | "right";
  onResize(width: number): void;
}

const MIN_WIDTH = 180;

/** The edge of a side panel: dragging it changes the width of its parent. */
export function Resizer({ name, max, side, onResize }: Props) {
  const [width, setWidth] = useState<number | null>(null);
  const move = (event: PointerEvent<HTMLElement>) => {
    const { currentTarget: handle, pointerId, clientX } = event;
    const panel = handle.parentElement?.getBoundingClientRect();
    if (!panel || !handle.hasPointerCapture(pointerId)) return;
    const wanted = side === "right" ? clientX - panel.left : panel.right - clientX;
    const next = Math.round(Math.min(max, Math.max(MIN_WIDTH, wanted)));
    setWidth(next);
    onResize(next);
  };
  const finish = () => {
    if (width !== null) changeSettings({ [name]: width });
    setWidth(null);
  };
  return (
    <div
      className={`resizer resizer--${side}`}
      onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
      onPointerMove={move}
      onPointerUp={finish}
    />
  );
}
