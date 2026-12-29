/** A node of the accessibility tree, as the DevTools protocol gives it. */
export interface AxNode {
  nodeId: string;
  parentId?: string;
  childIds?: string[];
  ignored?: boolean;
  backendDOMNodeId?: number;
  role?: { value?: unknown };
  name?: { value?: unknown };
  value?: { value?: unknown };
  properties?: { name: string; value: { value?: unknown } }[];
}

/** Elements an agent can act on; they get a number. */
const ACTIVE = new Set([
  ...["button", "link", "textbox", "searchbox", "combobox", "checkbox", "radio", "switch", "slider", "spinbutton"],
  ...["option", "menuitem", "menuitemcheckbox", "menuitemradio", "tab", "treeitem", "listbox", "DisclosureTriangle"],
]);
/** Boxes that say nothing by themselves; their content is shown in their place. */
const PLAIN = new Set(["generic", "none", "presentation", "InlineTextBox", "LineBreak", "ListMarker", "RootWebArea"]);
const STATES = ["checked", "expanded", "selected", "disabled", "pressed", "required", "invalid", "level", "focused"];
const LIMIT = 40_000;

const text = (value: unknown) =>
  value === undefined || value === null ? "" : String(value).replace(/\s+/g, " ").trim();

function describe(node: AxNode, role: string): string {
  const name = text(node.name?.value);
  if (role === "StaticText") return name;
  const states = (node.properties ?? [])
    .filter(({ name, value }) => STATES.includes(name) && value.value !== false && value.value !== "false")
    .map(({ name, value }) => (value.value === true || value.value === "true" ? name : `${name}=${text(value.value)}`));
  const value = text(node.value?.value);
  return [
    role,
    ...(ACTIVE.has(role) && node.backendDOMNodeId ? [`[${node.backendDOMNodeId}]`] : []),
    ...(name ? [`"${name}"`] : []),
    ...(value && value !== name ? [`value="${value}"`] : []),
    ...states,
  ].join(" ");
}

export interface Outline {
  text: string;
  /** Numbers of the elements the agent has seen. */
  refs: Set<number>;
}

/** Writes the tree down line by line. */
class Writer {
  readonly lines: string[] = [];
  readonly refs = new Set<number>();
  private length = 0;

  constructor(private readonly nodes: Map<string, AxNode>) {}

  get full(): boolean {
    return this.length > LIMIT;
  }

  /** `parent` is the name of the element around: the text of a button repeats it. */
  visit(node: AxNode, depth: number, parent: string): void {
    if (this.full) return;
    const role = text(node.role?.value);
    const name = text(node.name?.value);
    const isText = role === "StaticText";
    const shown = !node.ignored && !PLAIN.has(role) && !(isText && parent.includes(name));
    if (shown) this.write(node, role, depth);
    if (isText) return;
    for (const child of this.children(node)) this.visit(child, shown ? depth + 1 : depth, shown ? name : parent);
  }

  private children(node: AxNode): AxNode[] {
    return (node.childIds ?? []).flatMap((id) => this.nodes.get(id) ?? []);
  }

  private write(node: AxNode, role: string, depth: number): void {
    const line = `${"  ".repeat(depth)}${describe(node, role)}`;
    this.lines.push(line);
    this.length += line.length + 1;
    if (ACTIVE.has(role) && node.backendDOMNodeId) this.refs.add(node.backendDOMNodeId);
  }
}

/** The page in words: what a screen reader would tell, with numbers for the elements to act on. */
export function outline(nodes: AxNode[]): Outline {
  const writer = new Writer(new Map(nodes.map((node) => [node.nodeId, node])));
  for (const node of nodes) if (!node.parentId) writer.visit(node, 0, "");
  if (writer.full) writer.lines.push("… The page is longer. Use `evaluate` to read the rest of it.");
  return { text: writer.lines.join("\n"), refs: writer.refs };
}
