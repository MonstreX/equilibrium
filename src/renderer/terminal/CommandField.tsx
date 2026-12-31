import { t } from "@shared/texts";
import { type KeyboardEvent, type Ref, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Choices } from "../chat/ComposerParts";
import { fieldAction } from "../keys";
import { isAway } from "../machines";
import { showError } from "../state";
import { FieldActions, type Offer, replaceText } from "./field-actions";
import type { FieldState } from "./prompt";
import type { TerminalSession } from "./session";

export interface FieldHandle {
  /** Puts text where the caret is and gives the field the focus. */
  insert(text: string): void;
  /** Puts text before everything else; the caret stays at its place in the text. */
  prepend(text: string): void;
  text(): string;
}

interface Props {
  tabId: string;
  projectId: string;
  session: TerminalSession;
  state: FieldState;
  ref: Ref<FieldHandle>;
}

/** What stood in the fields of a server when its connection broke. */
const parted = new Map<string, string>();

/** The width of the prompt before the text, or `null` if it leaves too little place for it. */
function useIndent() {
  const prompt = useRef<HTMLSpanElement>(null);
  const [indent, setIndent] = useState<number | null>(0);
  useLayoutEffect(() => {
    const element = prompt.current;
    const line = element?.parentElement;
    if (!element || !line) return;
    const measure = () => {
      const { width } = element.getBoundingClientRect();
      setIndent(width > line.clientWidth * 0.7 ? null : width);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(line);
    measure();
    return () => observer.disconnect();
  }, []);
  return { prompt, indent };
}

/** Rows and pieces of a prompt have no other name than their place. */
const numbered = <T,>(items: T[]) => items.map((item, id) => ({ id, item }));

/** The place of the command under the output. It begins with the prompt of the shell, and the shell runs its text. */
export function CommandField({ tabId, projectId, session, state, ref }: Props) {
  const field = useRef<HTMLTextAreaElement>(null);
  /** What has come while the field was not there. */
  const waiting = useRef("");
  const [offer, setOffer] = useState<Offer | null>(null);
  const actions = useMemo(() => new FieldActions(tabId, session, () => field.current, setOffer), [tabId, session]);
  const { prompt, indent } = useIndent();
  const { id } = state;
  const open = state.phase === "open";

  useImperativeHandle(
    ref,
    () => ({
      insert: (text) => {
        if (!field.current) {
          waiting.current += text;
          return;
        }
        field.current.focus();
        if (text) document.execCommand("insertText", false, text);
      },
      prepend: (text) => {
        const element = field.current;
        if (!element) {
          waiting.current = text + waiting.current;
          return;
        }
        const { value, selectionStart } = element;
        replaceText(element, { text: text + value, caret: text.length + selectionStart });
      },
      text: () => field.current?.value ?? "",
    }),
    [],
  );
  useLayoutEffect(() => {
    const element = field.current;
    if (!open || !element || !id) return;
    const text = (parted.get(tabId) ?? "") + waiting.current + session.fieldShown();
    parted.delete(tabId);
    waiting.current = "";
    // Without the focus: the user may be working in another pane.
    element.value = text;
    element.setSelectionRange(text.length, text.length);
  }, [open, id, session, tabId]);
  useLayoutEffect(
    () => () => {
      const text = field.current?.value;
      if (text && isAway(projectId)) parted.set(tabId, text);
    },
    [tabId, projectId],
  );

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    const { value, selectionStart, selectionEnd } = event.currentTarget;
    const taken = actions.onListKey(event.key);
    const action = taken ? null : fieldAction(event, { text: value, from: selectionStart, to: selectionEnd });
    if (!taken && !action) return;
    event.preventDefault();
    if (action) Promise.resolve(actions.actions[action]()).catch(showError);
  };

  return (
    <section
      className="command-field"
      aria-label={t().terminal.input}
      hidden={state.phase === "closed"}
      ref={session.setField}
    >
      {open && offer && offer.names.length > 0 && (
        <Choices
          choices={offer.names.map((name) => ({ value: name, name }))}
          marked={offer.marked}
          onChoose={({ name }) => actions.choose(offer.names.indexOf(name))}
        />
      )}
      {numbered(state.prompt.slice(0, -1)).map(({ id, item }) => (
        <PromptLine key={id} runs={item} />
      ))}
      <div className="command-field__line">
        <span ref={prompt} className={`command-field__prompt${indent === null ? " command-field__prompt--long" : ""}`}>
          <PromptLine runs={state.prompt.at(-1) ?? []} />
        </span>
        {open && (
          <textarea
            key={id}
            ref={field}
            className="command-field__text"
            aria-label={t().terminal.command}
            rows={1}
            spellCheck={false}
            style={{ textIndent: `${indent ?? 0}px` }}
            onInput={() => actions.typed()}
            onKeyDown={onKeyDown}
            onPaste={(event) => {
              event.preventDefault();
              session.pasteClipboard(event.clipboardData.getData("text/plain"));
            }}
          />
        )}
      </div>
    </section>
  );
}

function PromptLine({ runs }: { runs: FieldState["prompt"][number] }) {
  return (
    <span className="command-field__runs">
      {numbered(runs).map(({ id, item }) => (
        <span key={id} style={item.style}>
          {item.text}
        </span>
      ))}
    </span>
  );
}
