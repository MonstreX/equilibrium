/** What is kept for the open tabs; the same object if no tab has gone. */
export function onlyOpen<T>(kept: Record<string, T>, open: Set<string>): Record<string, T> {
  const entries = Object.entries(kept);
  const left = entries.filter(([tabId]) => open.has(tabId));
  return left.length === entries.length ? kept : Object.fromEntries(left);
}
