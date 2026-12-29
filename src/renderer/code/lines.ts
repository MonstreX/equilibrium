/** Lines of a finished text never change their places, so the number of a line is its key. */
export function numbered<T>(lines: T[]): { key: number; line: T }[] {
  return lines.map((line, key) => ({ key, line }));
}
