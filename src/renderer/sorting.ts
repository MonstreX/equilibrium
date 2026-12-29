import type { PointerEvent as ReactPointerEvent } from "react";
import { flushSync } from "react-dom";
import { allowedMove, movesFor, moveTo, nearestPlace, type Place, placeAfter } from "./order";

/** A press that moves less than this is a click. */
const START_PX = 5;
/** The same time as in `sorting.css`. */
const SLIDE_MS = 160;
/** Near the edge of a list that is longer than its window, the list scrolls. */
const EDGE_PX = 28;
const SCROLL_PX = 8;
/** So long the element is held over a folded group until that opens. */
const HOLD_MS = 700;

interface Sorting {
  axis: "x" | "y";
  /** `dragged`: the one that has a new place among the `ids`. */
  onSort(ids: string[], dragged: string): void;
}

/** A list with several parts: its rows are the elements of all parts and the heads between them. */
interface Parts {
  /** The element is held over the head of a folded part, which opens at once. After Esc it is folded again. */
  onFold(headId: string, folded: boolean): void;
  /** The element was dropped on a place outside of the list that has `data-drop-target`. */
  onDropOutside(dragged: string): void;
}

let dragging = false;

/**
 * Lets the user reorder the children of a list, for its `onPointerDown`. The children have `data-sort-id`; the element
 * that scrolls has `data-sort-scroll`. React knows nothing about the movement: it only gets the order at the end.
 */
export function startSorting(event: ReactPointerEvent<HTMLElement>, sorting: Sorting): void {
  const list = event.currentTarget;
  const item = pressedItem(event);
  // The child of a list inside of this one belongs to that list.
  if (item && item.parentElement === list) new Drag(list, item, event.nativeEvent, sorting, childrenOf);
}

/**
 * The same for elements that also move from one part of the list into another. Every part begins with a head that has
 * `data-head-id`, and `data-folded` if its elements are not shown; the elements have `data-row`. An element belongs to
 * the head above it.
 */
export function startSortingParts(event: ReactPointerEvent<HTMLElement>, sorting: Sorting & Parts): void {
  const item = pressedItem(event);
  if (item && "row" in item.dataset) new Drag(event.currentTarget, item, event.nativeEvent, sorting, rowsOf, sorting);
}

function pressedItem(event: ReactPointerEvent<HTMLElement>): HTMLElement | null {
  const pressed = event.target as Element;
  if (dragging || event.button !== 0 || pressed.closest("input, dialog, [popover]")) return null;
  return pressed.closest<HTMLElement>("[data-sort-id]");
}

function childrenOf(list: HTMLElement): HTMLElement[] {
  return [...list.children]
    .filter((child): child is HTMLElement => child instanceof HTMLElement && "sortId" in child.dataset)
    .sort((a, b) => Number(a.style.order) - Number(b.style.order));
}

const rowsOf = (list: HTMLElement) => [...list.querySelectorAll<HTMLElement>("[data-head-id], [data-row]")];

const isHead = (row: HTMLElement | undefined) => row !== undefined && "headId" in row.dataset;
const idOf = ({ dataset }: HTMLElement) => dataset.headId ?? dataset.sortId ?? "";

/** The place outside of the list the pointer is on. The dragged element itself may lie over it. */
function targetAt({ clientX, clientY }: PointerEvent): HTMLElement | undefined {
  const targets = document
    .elementsFromPoint(clientX, clientY)
    .map((element) => element.closest<HTMLElement>("[data-drop-target]"));
  return targets.find((target) => target !== null) ?? undefined;
}

/** The press has become a drag, so the buttons under the pointer must not take it for a click. */
function swallowClick(released: boolean): void {
  const stop = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };
  const forget = () => setTimeout(() => window.removeEventListener("click", stop, true));
  window.addEventListener("click", stop, true);
  if (released) forget();
  else window.addEventListener("pointerup", forget, { once: true });
}

class Drag {
  private items: HTMLElement[];
  private from: number;
  private readonly scroller: HTMLElement;
  private readonly listeners = new AbortController();
  private places: Place[] = [];
  private to: number;
  private started = false;
  private pointer: number;
  /** From the beginning of the element to the pointer that holds it. */
  private grip = 0;
  /** Where the list was scrolled to when the places were measured. */
  private scrolled = 0;
  private frame = 0;
  /** The head whose part the element would go into now. */
  private head: HTMLElement | undefined;
  private hold: ReturnType<typeof setTimeout> | undefined;
  /** The place outside of the list the element would go to now. */
  private target: HTMLElement | undefined;
  /** The parts that have opened under the element. */
  private readonly opened: string[] = [];

  constructor(
    private readonly list: HTMLElement,
    private readonly item: HTMLElement,
    private readonly press: PointerEvent,
    private readonly sorting: Sorting,
    private readonly collect: (list: HTMLElement) => HTMLElement[],
    private readonly parts?: Parts,
  ) {
    this.items = collect(list);
    this.from = this.items.indexOf(item);
    this.to = this.from;
    this.scroller = list.closest<HTMLElement>("[data-sort-scroll]") ?? list;
    this.pointer = this.along(press);
    const { signal } = this.listeners;
    window.addEventListener("pointermove", (event) => this.move(event), { signal });
    window.addEventListener("pointerup", () => this.finish(true, true), { signal });
    window.addEventListener("pointercancel", () => this.finish(false, true), { signal });
    window.addEventListener("keydown", (event) => this.key(event), { signal, capture: true });
  }

  private along({ clientX, clientY }: PointerEvent): number {
    return this.sorting.axis === "x" ? clientX : clientY;
  }

  private scroll(): number {
    return this.sorting.axis === "x" ? this.scroller.scrollLeft : this.scroller.scrollTop;
  }

  private span(element: HTMLElement): Place {
    const { left, top, width, height } = element.getBoundingClientRect();
    return this.sorting.axis === "x" ? { start: left, size: width } : { start: top, size: height };
  }

  private key(event: KeyboardEvent): void {
    if (event.key !== "Escape" || !this.started) return;
    event.preventDefault();
    event.stopPropagation();
    this.finish(false, false);
  }

  private move(event: PointerEvent): void {
    const { press } = this;
    if (!this.started) {
      if (Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) < START_PX) return;
      this.begin();
    }
    this.pointer = this.along(event);
    this.target = this.parts && targetAt(event);
    this.follow();
  }

  private begin(): void {
    dragging = true;
    this.started = true;
    this.measure();
    this.grip = this.pointer - this.places[this.from].start;
    // The pointer may leave the list and the window.
    this.list.setPointerCapture(this.press.pointerId);
    this.list.dataset.sorting = this.parts ? "parts" : "";
    this.item.dataset.sort = "dragged";
    this.frame = requestAnimationFrame(this.scrollAtEdge);
  }

  private measure(): void {
    this.places = this.items.map((item) => this.span(item));
    this.scrolled = this.scroll();
  }

  private follow(): void {
    const { places, from } = this;
    // Nothing goes above the first head.
    const first = isHead(this.items[0]) ? 1 : 0;
    const wanted = this.pointer - this.grip - places[from].start + this.scroll() - this.scrolled;
    const move = allowedMove(places, from, wanted, first);
    if (this.target) {
      this.to = from;
      this.show(movesFor(places, from, from).with(from, move));
      this.aim(this.target);
      return;
    }
    this.to = this.parts
      ? (this.underHead() ?? nearestPlace(places, from, move, first))
      : placeAfter(places, from, move);
    this.show(movesFor(places, from, this.to).with(from, move));
    if (this.parts) this.aim(this.headAbove());
  }

  /**
   * The place under the head the pointer is on. A part that shows no elements is aimed at by its row, however high the
   * dragged one is. That row slides away from under the pointer when the element comes in, so it counts both where it is
   * drawn and where it stood. A part above is aimed at in the same way; on the way down its rows are passed one by one.
   */
  private underHead(): number | undefined {
    const { places, items, item, from } = this;
    const pointer = this.pointer + this.scroll() - this.scrolled;
    const isOn = (start: number, { size }: Place) => pointer >= start && pointer < start + size;
    const isBare = (index: number) => {
      const next = items.slice(index + 1).find((other) => other !== item);
      return isHead(items[index]) && (next === undefined || isHead(next));
    };
    const drawn = movesFor(places, from, this.to);
    const isSeen = (place: Place, index: number) => isBare(index) && isOn(place.start + drawn[index], place);
    const hasStood = (place: Place, index: number) =>
      (isBare(index) || (index < from && isHead(items[index]))) && isOn(place.start, place);
    const seen = places.findIndex(isSeen);
    const head = seen >= 0 ? seen : places.findIndex(hasStood);
    if (head < 0) return undefined;
    return head > from ? head : head + 1;
  }

  private headAbove(): HTMLElement | undefined {
    const others = this.items.filter((item) => item !== this.item);
    return others.slice(0, this.to).findLast(isHead);
  }

  /** Marks the part the element would go into; a folded one opens after a while. */
  private aim(head: HTMLElement | undefined): void {
    if (head === this.head) return;
    clearTimeout(this.hold);
    if (this.head) delete this.head.dataset.aim;
    this.head = head;
    if (!head) return;
    head.dataset.aim = "";
    if ("folded" in head.dataset) this.hold = setTimeout(() => this.openPart(head), HOLD_MS);
  }

  /** The rows of the part come in between, so everything is measured anew, as if nothing had been moved. */
  private openPart(head: HTMLElement): void {
    this.opened.push(idOf(head));
    flushSync(() => this.parts?.onFold(idOf(head), false));
    const { list } = this;
    this.items = this.collect(list);
    this.from = this.items.indexOf(this.item);
    if (this.from < 0) {
      this.finish(false, false);
      return;
    }
    delete list.dataset.sorting;
    this.show([]);
    this.measure();
    list.dataset.sorting = "parts";
    this.follow();
  }

  private show(moves: number[]): void {
    const name = this.sorting.axis === "x" ? "translateX" : "translateY";
    this.items.forEach((item, index) => {
      item.style.transform = moves[index] ? `${name}(${moves[index]}px)` : "";
    });
  }

  private readonly scrollAtEdge = () => {
    const { start, size } = this.span(this.scroller);
    const step = this.pointer < start + EDGE_PX ? -SCROLL_PX : this.pointer > start + size - EDGE_PX ? SCROLL_PX : 0;
    if (step && !this.target) {
      this.scroller.scrollBy(this.sorting.axis === "x" ? { left: step } : { top: step });
      this.follow();
    }
    this.frame = requestAnimationFrame(this.scrollAtEdge);
  };

  private finish(accepted: boolean, released: boolean): void {
    this.listeners.abort();
    if (!this.started) return;
    cancelAnimationFrame(this.frame);
    this.aim(undefined);
    swallowClick(released);
    if (!accepted) this.to = this.from;
    if (!accepted) this.target = undefined;
    // The element slides into its place, and only then the list gets its new order.
    this.item.dataset.sort = "landing";
    if (this.from >= 0) this.show(movesFor(this.places, this.from, this.to));
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setTimeout(() => this.settle(accepted), still ? 0 : SLIDE_MS);
  }

  /** The new order takes the place of the movement within one frame, so nothing jumps. */
  private settle(accepted: boolean): void {
    const now = this.collect(this.list);
    const same = now.length === this.items.length && now.every((item, index) => item === this.items[index]);
    delete this.list.dataset.sorting;
    delete this.item.dataset.sort;
    this.show([]);
    dragging = false;
    if (!accepted) for (const head of this.opened) this.parts?.onFold(head, true);
    const { target } = this;
    if (target) this.parts?.onDropOutside(idOf(this.item));
    // A tab may have been opened or closed meanwhile; then the places mean nothing any more.
    if (!same || this.to === this.from) return;
    const ids = this.items.map(idOf);
    flushSync(() => this.sorting.onSort(moveTo(ids, ids[this.from], ids[this.to]), ids[this.from]));
  }
}
