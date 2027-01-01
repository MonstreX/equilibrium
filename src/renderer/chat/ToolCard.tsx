import { shownBy } from "@shared/pictures";
import { t } from "@shared/texts";
import { useContext, useMemo } from "react";
import { CodeLine } from "../code/CodeLine";
import { useHighlight } from "../code/highlight";
import { languageOf } from "../code/language";
import { numbered } from "../code/lines";
import { Chevron } from "../components/Chevron";
import { IconButton } from "../components/IconButton";
import { showError, useSettings } from "../state";
import { useTheme } from "../theme";
import { DiffView } from "./DiffView";
import { useFold } from "./folding";
import { LinkedFiles } from "./links";
import { CopyButton, Markdown } from "./Markdown";
import { openLinked } from "./open";
import { commandLanguage, readOutput } from "./output";
import { ShownPicture, WithPictures } from "./PictureViews";
import { ShownPage } from "./ShownPage";
import { describeTool, otherInput, type ToolItem, toolDiffs, toolFile, toolKind } from "./tools";

const MARKS: Record<ToolItem["status"], string> = { running: "●", done: "✓", error: "!" };

interface OutputProps {
  text: string;
  language?: string;
  /** Numbers of the lines, if the text is a part of a file. */
  numbers?: string[];
}

function Output({ text, language, numbers }: OutputProps) {
  const { syntax } = useTheme();
  const tokens = useHighlight(text, language, syntax);
  const lines = useMemo(() => text.split("\n"), [text]);
  return (
    <div className="tool-output">
      <CopyButton text={text} />
      <pre className="tool-output__text">
        {tokens || numbers
          ? numbered(lines).map(({ key, line }) => (
              <span key={key}>
                {numbers && <span className="tool-output__number">{numbers[key]}</span>}
                <CodeLine text={line} tokens={tokens?.[key]} />
                {"\n"}
              </span>
            ))
          : text}
      </pre>
    </div>
  );
}

/** What the agent has got back; what belongs to a file looks as in this file. */
function Result({ item }: { item: ToolItem }) {
  const { result = "", input, status } = item;
  const { text, numbers, language, rest } = useMemo(
    () => readOutput(result, status === "error" ? undefined : toolFile(input)),
    [result, input, status],
  );
  return (
    <>
      {text && <Output text={text} language={language} numbers={numbers} />}
      {rest && <Output text={rest} />}
    </>
  );
}

/** Everything the agent has asked for. Before a permission is given, the user sees exactly this. */
export function ToolInput({ name, input }: { name: string; input: Record<string, unknown> }) {
  // The colours belong to these lines, so they are made only once.
  const diffs = useMemo(() => toolDiffs(name, input), [name, input]);
  const rest = otherInput(name, input);
  const command = commandLanguage(name, input);
  return (
    <>
      {numbered(diffs).map(({ key, line: { path, title, lines } }) => (
        <div key={key}>
          {title && <p className="diff__title">{title}</p>}
          <DiffView lines={lines} language={languageOf(path)} />
        </div>
      ))}
      {name === "ExitPlanMode" && <Markdown text={String(input.plan ?? "")} />}
      {command && <Output text={String(input.command ?? "")} language={command} />}
      {rest && <Output text={JSON.stringify(rest, null, 2)} language="json" />}
    </>
  );
}

interface Props {
  item: ToolItem;
  /** Paths inside it are shown without it. */
  folder: string;
  /** Actions of subtasks by the id of the subtask; one of them may be a subtask itself. */
  nested?: Map<string, ToolItem[]>;
  onOpen?(): void;
}

/** An action of the agent. What one shows to the user stands in the place of its card, unless the user does not want that. */
export function ToolCard(props: Props) {
  const { agentShows } = useSettings();
  const shown = agentShows ? shownBy(props.item) : undefined;
  if (shown === "page") return <ShownPage item={props.item} />;
  if (shown === "picture") return <ShownPicture item={props.item} />;
  return <Card {...props} />;
}

/** An action folded into one line. */
function Card({ item, folder, nested, onOpen }: Props) {
  const base = useContext(LinkedFiles);
  const { openEdits } = useSettings();
  const { open, onToggle } = useFold(openEdits && toolKind(item.name) === "edit", onOpen);
  const { title, detail } = describeTool(item.name, item.input, folder);
  const file = toolFile(item.input);
  const card = (
    <details className="tool-card" open={open} onToggle={onToggle}>
      <summary className="tool-card__line">
        <Chevron />
        <span className="tool-card__title">{title}</span>
        <span className="tool-card__detail">{detail}</span>
        <span
          className={`tool-card__state tool-card__state--${item.status}`}
          role="img"
          aria-label={t().tools.states[item.status]}
        >
          {MARKS[item.status]}
        </span>
      </summary>
      {open && (
        <div className="tool-card__body">
          {file && base?.projectId && (
            <IconButton
              icon="file"
              label={t().tools.openFile}
              onClick={() => openLinked(base, file).catch(showError)}
            />
          )}
          <ToolInput name={item.name} input={item.input} />
          {nested?.get(item.id)?.map((child) => (
            <ToolCard key={child.id} item={child} folder={folder} nested={nested} />
          ))}
          {item.result && <Result item={item} />}
        </div>
      )}
    </details>
  );
  return (
    <WithPictures item={item} name={detail || title}>
      {card}
    </WithPictures>
  );
}
