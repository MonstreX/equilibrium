export const TOOLS = ["arrow", "frame", "pen", "text", "number"] as const;
export type Tool = (typeof TOOLS)[number];

/** Seen on light and on dark pictures, whatever the theme of the app is. */
export const COLOURS = { red: "#e8473f", yellow: "#f0a91b", green: "#1fa45a", blue: "#2f6fed" } as const;
export type Colour = keyof typeof COLOURS;

export interface Point {
  x: number;
  y: number;
}

/** Something drawn on a picture, in dots of the picture. */
export interface Mark {
  id: string;
  tool: Tool;
  colour: Colour;
  /** Of an arrow and a frame both ends, of the pen the whole way, of the others the place. */
  points: Point[];
  /** Of a text and a number. */
  text?: string;
}

/** What is drawn, and what has been taken back and can come again. */
export interface Marks {
  done: Mark[];
  undone: Mark[];
}

export const NO_MARKS: Marks = { done: [], undone: [] };

export const put = ({ done }: Marks, mark: Mark): Marks => ({ done: [...done, mark], undone: [] });

export function undo({ done, undone }: Marks): Marks {
  const last = done.at(-1);
  return last ? { done: done.slice(0, -1), undone: [...undone, last] } : { done, undone };
}

export function redo({ done, undone }: Marks): Marks {
  const last = undone.at(-1);
  return last ? { done: [...done, last], undone: undone.slice(0, -1) } : { done, undone };
}

export const nextNumber = ({ done }: Marks): string => String(done.filter(({ tool }) => tool === "number").length + 1);

/** The mark that is being drawn goes on to this point. */
export function drawnTo(mark: Mark, point: Point): Mark {
  const points = mark.tool === "pen" ? [...mark.points, point] : [mark.points[0], point];
  return { ...mark, points };
}

/** A click that was no drawing leaves nothing behind. `unit`: dots of the picture in one of the screen. */
export function isDrawn({ tool, points }: Mark, unit: number): boolean {
  const [first] = points;
  const last = points.at(-1) ?? first;
  if (tool === "pen") return points.length > 3;
  return Math.hypot(last.x - first.x, last.y - first.y) > 6 * unit;
}

const at = ({ x, y }: Point) => `${x.toFixed(1)} ${y.toFixed(1)}`;

/** The line of an arrow with its head, or that of the pen. */
export function pathOf({ tool, points }: Mark, unit: number): string {
  if (tool === "pen") return `M${points.map(at).join("L")}`;
  const [from, to] = points;
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const side = (turn: number): Point => ({
    x: to.x - 14 * unit * Math.cos(angle + turn),
    y: to.y - 14 * unit * Math.sin(angle + turn),
  });
  return `M${at(from)}L${at(to)}M${at(side(0.5))}L${at(to)}L${at(side(-0.5))}`;
}

/**
 * How large a picture is shown while it is being marked: as it is or smaller, but a small one is made larger, for nobody
 * could draw on it.
 */
export function shownScale(
  picture: { width: number; height: number },
  room: { width: number; height: number },
): number {
  const larger = Math.max(1, Math.min(4, 600 / Math.max(picture.width, picture.height)));
  return Math.min(larger, room.width / picture.width, room.height / picture.height);
}
