/**
 * What is asked of an element in the page. It runs in a world of its own, so the scripts of the page neither see nor change
 * it. These are texts and not functions, because this process does not know the types of a page.
 */

export const NAME_LIMIT = 60;

/** As the protocol describes it. */
export interface Node {
  backendNodeId: number;
  nodeName: string;
  /** Names and values by turns. */
  attributes?: string[];
}

/** The words of a page in one line: as a quote they cannot end the quote. */
export const line = (text: unknown, limit: number): string => {
  const words = String(text ?? "")
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim();
  return words.length > limit ? `${words.slice(0, limit)}…` : words;
};

/** As `button.buy`, or `button#buy`. */
export function shortName({ nodeName, attributes = [] }: Pick<Node, "nodeName" | "attributes">): string {
  const firstOf = (name: string) => {
    const at = attributes.findIndex((one, index) => index % 2 === 0 && one === name);
    return at < 0 ? "" : attributes[at + 1].trim().split(/\s+/)[0];
  };
  const [id, first] = [firstOf("id"), firstOf("class")];
  return line(`${nodeName.toLowerCase()}${id ? `#${id}` : first ? `.${first}` : ""}`, NAME_LIMIT);
}

/** What `::before` and the like draw is no element but belongs to one. */
const ITSELF = "(this instanceof Element ? this : this.element)";

/** The element itself. Of a drawing the whole one: its lines mean nothing to anybody. Nothing for the page as a whole. */
export const WHOLE = `function () {
  let one = ${ITSELF};
  while (one.ownerSVGElement) one = one.ownerSVGElement;
  return one === document.documentElement || one === document.body ? null : one;
}`;

/** Moves the nearest thing around the element that can be moved. */
export const MOVE = `function (right, down) {
  const around = (one) => one.parentElement ?? one.getRootNode().host ?? one.ownerDocument.defaultView.frameElement;
  for (let one = ${ITSELF}; one; one = around(one)) {
    const document = one.ownerDocument;
    const isPage = one === document.scrollingElement;
    const { overflowX, overflowY } = document.defaultView.getComputedStyle(one);
    const moves = (overflow) => isPage || overflow === "auto" || overflow === "scroll";
    const { scrollLeft, scrollTop } = one;
    const left = moves(overflowX) ? right : 0;
    const top = moves(overflowY) ? down : 0;
    one.scrollBy({ left, top, behavior: "instant" });
    if (one.scrollLeft !== scrollLeft || one.scrollTop !== scrollTop) return true;
  }
  return false;
}`;

/**
 * The shortest path that leads to this element alone, and its words. What is typed is never read, be it into a field or into
 * a text that can be edited, inside of the element or of what names it. The name for screen readers is no help: the browser
 * puts the values of fields into it.
 */
export const FACTS = `function () {
  const nameOf = (one) => {
    if (one.id) return "#" + CSS.escape(one.id);
    const classes = [...one.classList].slice(0, 2).map((name) => "." + CSS.escape(name));
    return one.localName + classes.join("");
  };
  const pathOf = (one) => {
    const root = one.getRootNode();
    const steps = [];
    for (let step = one; step; step = step.parentElement) {
      let name = nameOf(step);
      const beside = [...(step.parentElement?.children ?? [])].filter((other) => other !== step && other.matches(name));
      if (beside.length > 0) name += ":nth-child(" + ([...step.parentElement.children].indexOf(step) + 1) + ")";
      steps.unshift(name);
      if (root.querySelectorAll(steps.join(" > ")).length === 1) break;
    }
    return (root.host ? pathOf(root.host) + " >>> " : "") + steps.join(" > ");
  };
  const TYPED = "input, textarea, select, [contenteditable]:not([contenteditable=false]), " +
    "[role=textbox], [role=searchbox], [role=combobox]";
  const isTyped = (one) => one.isContentEditable || one.closest(TYPED) || one.ownerDocument.designMode === "on";
  const isUnseen = (one) => one.matches("script, style, template") || getComputedStyle(one).display === "none";
  const wordsOf = (one) => {
    if (isTyped(one)) return "";
    if (one.ownerSVGElement === null) return one.querySelector("title")?.textContent ?? "";
    if (!one.querySelector(TYPED)) return one.innerText || one.querySelector("img[alt]")?.alt || "";
    const { SHOW_ELEMENT, SHOW_TEXT, FILTER_ACCEPT, FILTER_REJECT, FILTER_SKIP } = NodeFilter;
    const texts = document.createTreeWalker(one, SHOW_ELEMENT | SHOW_TEXT, (node) =>
      node.nodeType === Node.TEXT_NODE ? FILTER_ACCEPT : isTyped(node) || isUnseen(node) ? FILTER_REJECT : FILTER_SKIP);
    const words = [];
    while (texts.nextNode()) words.push(texts.currentNode.data);
    return words.join(" ");
  };
  const all = (others) => [...others].map((one) => (one ? wordsOf(one) : "")).join(" ").trim();
  const said = (name) => (this.getAttribute(name) ?? "").trim();
  const named = said("aria-labelledby").split(" ").filter(Boolean).map((id) => this.getRootNode().getElementById(id));
  const isButton = this.matches("input[type=button], input[type=submit], input[type=reset]");
  const text = all(named) || said("aria-label") || said("alt") || (isButton && this.value) ||
    all(this.labels ?? []) || wordsOf(this).trim() || said("placeholder") || said("title");
  return { selector: pathOf(this), text: text.slice(0, 2000) };
}`;
