import type { ChatImage } from "./types";

/** An element of a page under a still picture of it; everything in units of the page. */
export interface PickedBox {
  /** A number that belongs to this element as long as its page is open. */
  element: number;
  /** Short, as `button.buy`. */
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The page as it stands still while the user chooses elements in it. */
export interface PickView {
  /** A PNG in base64. */
  picture: string;
  width: number;
  height: number;
  /** How many units of the screen one unit of the page takes. */
  scale: number;
  /** Where the elements are now that have been taken already. Those that are gone are missing. */
  places: PickedBox[];
}

/** What the chat is told of an element. The words come from the page and may say anything. */
export interface PickedElement {
  name: string;
  selector: string;
  /** What it is for a screen reader; empty if nothing special. */
  role: string;
  text: string;
  /** Of the page, without what may be a secret. */
  url: string;
  /** Of the frame it stands in, if it is not in the page itself. */
  frame?: string;
  width: number;
  height: number;
  image: ChatImage;
}
