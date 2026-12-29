import { memo } from "react";
import type { ThemedToken } from "shiki";

/** A line with colours, or plain while there are none. */
export const CodeLine = memo(function CodeLine({ text, tokens }: { text: string; tokens?: ThemedToken[] }) {
  if (!tokens) return text;
  return tokens.map((token) => (
    <span key={token.offset} style={{ color: token.color }}>
      {token.content}
    </span>
  ));
});
