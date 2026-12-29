const ESC = "\u001b";

/** Whether a terminal has sent this by itself: a change of the focus or an answer to a question of a program. */
export function isReport(data: string): boolean {
  return new RegExp(`^(${ESC}\\[([IO]|[?>]?[0-9;]*[cnRt]|\\?[0-9;]*\\$y))+$`).test(data);
}
