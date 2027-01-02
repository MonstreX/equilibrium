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
 * The shortest path that leads to this element alone, and its words. What is typed into fields is never read: `innerText`
 * leaves it out, and a field itself is not asked.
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
  const isField = this.matches("input, textarea, select");
  return { selector: pathOf(this), text: isField ? "" : String(this.innerText ?? "").slice(0, 2000) };
}`;
