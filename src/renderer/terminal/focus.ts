/** Gives the keys to the terminal the user works in: to its input field or to the program in it. */
export function focusTerminal(): void {
  const view = document.querySelector(".terminal-view--current:not([hidden])");
  const field = view?.querySelector<HTMLElement>(".command-field__text");
  (field ?? view?.querySelector<HTMLElement>(".xterm-helper-textarea"))?.focus();
}
