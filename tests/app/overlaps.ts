import type { Page } from "playwright-core";

interface Piece {
  own: Element;
  rect: DOMRect;
  kind: "words" | "field" | "button";
}

/** Runs in the page: every control and every line of words that is on the screen. */
function findPieces(): Piece[] {
  const controls = [...document.querySelectorAll("button, select, input, textarea, a")];
  const pieces: Piece[] = controls.map((own) => ({
    ...{ own, rect: own.getBoundingClientRect() },
    kind: own.matches("button, a") ? "button" : "field",
  }));
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, (text) =>
    text.textContent?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT,
  );
  while (texts.nextNode()) {
    const own = texts.currentNode.parentElement as Element;
    const range = document.createRange();
    range.selectNodeContents(texts.currentNode);
    pieces.push(...[...range.getClientRects()].map((rect) => ({ own, rect, kind: "words" as const })));
  }
  return pieces.filter(({ rect }) => rect.width > 0 && rect.bottom > 0 && rect.top < window.innerHeight);
}

/** Runs in the page: whether both are seen at a point where they meet, so that neither is cut off there. */
function meet(one: Piece, other: Piece): boolean {
  /** Lines of words and borders may touch. */
  const EDGE = 2;
  /** Lines may stand so close that only the room above and below their letters meets. */
  const free = one.kind === "words" && other.kind === "words" ? one.rect.height * 0.3 : 0;
  const left = Math.max(one.rect.left, other.rect.left);
  const right = Math.min(one.rect.right, other.rect.right);
  const top = Math.max(one.rect.top, other.rect.top);
  const bottom = Math.min(one.rect.bottom, other.rect.bottom);
  if (right - left <= EDGE || bottom - top <= EDGE + free) return false;
  if (one.own.contains(other.own) || other.own.contains(one.own)) return false;
  const there = document.elementsFromPoint((left + right) / 2, (top + bottom) / 2);
  // A row that is a button may hold others, as long as they leave its words free.
  const isButton = ({ own, kind }: Piece) =>
    kind === "button" || (kind === "words" && own.closest("button, a") !== null);
  const [upper, lower] = there.indexOf(one.own) < there.indexOf(other.own) ? [one, other] : [other, one];
  if (isButton(upper) && lower.kind === "button") return false;
  return there.includes(one.own) && there.includes(other.own);
}

/** Runs in the page: whether something was put above the other on purpose: a menu, a window, a sign, or what is dragged. */
function isAbove(one: Element, other: Element): boolean {
  for (let at: Element | null = one; at && !at.contains(other); at = at.parentElement) {
    const { position, transform, translate } = getComputedStyle(at);
    const isMoved = transform !== "none" || translate !== "none";
    if (isMoved || !["static", "relative"].includes(position) || at.matches("dialog, [popover]")) return true;
  }
  return false;
}

/** Runs in the page. */
function nameOf(one: Element): string {
  const words = one.getAttribute("aria-label") ?? one.textContent ?? "";
  return `${one.tagName.toLowerCase()}.${one.className} “${words.trim().slice(0, 40)}”`;
}

/** Words and controls of the page that lie on each other, as pairs to read. Every picture of a test looks for them. */
export const overlaps = (page: Page): Promise<string[]> =>
  page.evaluate(`(() => {
    ${[findPieces, meet, isAbove, nameOf].join("\n")}
    const pieces = findPieces();
    const lieOn = (one, other) => meet(one, other) && !isAbove(one.own, other.own) && !isAbove(other.own, one.own);
    const found = pieces.flatMap((one, index) =>
      pieces
        .filter((other, place) => place > index && lieOn(one, other))
        .map((other) => [nameOf(one.own), nameOf(other.own)].sort().join(" and ")),
    );
    return [...new Set(found)];
  })()`);
