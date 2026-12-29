/** `items` in the order of `ids`; those that are not named come last and keep their order. */
export function inOrder<T extends { id: string }>(items: T[], ids: string[]): T[] {
  const order = new Map(ids.map((id, index) => [id, index]));
  const place = ({ id }: T) => order.get(id) ?? ids.length;
  return items.toSorted((a, b) => place(a) - place(b));
}

/** The tabs of one project in a new order; the tabs of the others stay as they are. */
export function tabsInOrder<T extends { id: string; projectId: string }>(
  tabs: T[],
  projectId: string,
  ids: string[],
): T[] {
  const own = inOrder(
    tabs.filter((tab) => tab.projectId === projectId),
    ids,
  );
  return [...tabs.filter((tab) => tab.projectId !== projectId), ...own];
}
