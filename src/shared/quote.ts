/** For bash and other POSIX shells. */
export function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

/** PowerShell also ends a string at a typographic quote. */
export function powershellQuote(value: string): string {
  return `'${value.replace(/['\u2018-\u201b]/g, "$&$&")}'`;
}

/** Quotes a Windows path for cmd. A name in Windows cannot contain a double quote. */
export function quoteForCmd(path: string): string {
  // A percent sign works inside the quotes too, so each one stands outside with a caret.
  return `"${path.replaceAll("%", '"^%"')}"`;
}
