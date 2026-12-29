import { CodeLine } from "../code/CodeLine";
import { numbered } from "../code/lines";
import { type SideLine, useSides } from "../code/sides";

const SIGNS: Record<SideLine["kind"], string> = { same: " ", added: "+", removed: "−" };

export function DiffView({ lines, language }: { lines: SideLine[]; language?: string }) {
  const { colours } = useSides(lines, language);
  return (
    <pre className="diff">
      {numbered(lines).map(({ key, line }) => (
        <span key={key} className={`diff__line diff__line--${line.kind}`}>
          <span className="diff__sign">{SIGNS[line.kind]}</span>
          <CodeLine text={line.text} tokens={colours.get(line)} />
          {"\n"}
        </span>
      ))}
    </pre>
  );
}
