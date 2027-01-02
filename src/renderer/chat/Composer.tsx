import { t } from "@shared/texts";
import type { ChatInfo, ChatTab } from "@shared/types";
import {
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { TabUsage } from "../components/UsageView";
import { draggedFiles } from "../files/drag";
import { sendsMessage } from "../keys";
import { useIsAway } from "../machines";
import { isPicture, readPicture } from "../pictures";
import { bridge, send, settingsNow, showError } from "../state";
import { askAside } from "./aside";
import { Permissions } from "./ChatOptions";
import { Chooser } from "./Chooser";
import { type Choice, Choices, Pictures, SendButtons } from "./ComposerParts";
import { OpenPanel, usePanel } from "./OpenPanel";
import { exchangeShelf, Shelf, ShelfButton } from "./Shelf";
import { useSent } from "./sent";
import { type Draft, draftOf, saveDrafts, sendToAgent, setDraft, showConversations, useDraft } from "./store";
import {
  complete,
  infoPage,
  mention,
  pickCommands,
  resumeQuery,
  sideQuestion,
  type Token,
  tokenAt,
  withOwn,
} from "./suggest";
import { useWaiting, Waiting } from "./Waiting";

/** Of files that are no pictures the agent gets the paths. One on a server does not reach them, and the call says so. */
async function mentionsOf(tabId: string, files: File[]): Promise<string> {
  const paths = files.map((file) => bridge.pathOf(file)).filter(Boolean);
  if (paths.length === 0) return "";
  const translated = await bridge.invoke("translatePaths", tabId, paths);
  return translated.map((path) => `${mention(path)} `).join("");
}

interface Offer {
  choices: Choice[];
  /** The files are for what was typed before; the search for the last letters has not ended. */
  old: boolean;
}

/** Choices for what is being typed; files come from the project, commands from the agent. */
function useChoices(token: Token | null, { projectId, provider }: ChatTab, commands: ChatInfo["commands"]): Offer {
  const [found, setFound] = useState<{ query: string; files: string[] }>({ query: "", files: [] });
  const wanted = token?.kind === "file" ? token.query : null;
  useEffect(() => {
    if (wanted === null) return;
    let current = true;
    const show = (files: string[]) => {
      if (current) setFound({ query: wanted, files });
    };
    bridge.invoke("searchFiles", projectId, wanted).then(show, (error) => {
      show([]);
      showError(error);
    });
    return () => {
      current = false;
    };
  }, [projectId, wanted]);
  if (!token) return { choices: [], old: false };
  if (token.kind === "file") {
    const choices = found.files.map((path) => ({ value: mention(path), name: path }));
    return { choices, old: found.query !== token.query };
  }
  const choices = pickCommands(withOwn(commands, provider), token.query).map(({ name, description }) => ({
    value: `/${name}`,
    name: `/${name}`,
    description,
  }));
  return { choices, old: false };
}

/** The text field together with the place of the caret and the word that is being typed. */
function useField(tabId: string, text: string) {
  const field = useRef<HTMLTextAreaElement>(null);
  /** Where the caret goes once the changed text is in the field. */
  const caretAfter = useRef<number | null>(null);
  const [token, setToken] = useState<Token | null>(null);
  /** The frame shows it. */
  const [typing, setTyping] = useState(false);
  const place = useCallback((caret: number) => {
    field.current?.focus();
    field.current?.setSelectionRange(caret, caret);
  }, []);

  useEffect(() => {
    field.current?.focus();
    // A draft goes on at its end.
    field.current?.setSelectionRange(field.current.value.length, field.current.value.length);
  }, []);
  useLayoutEffect(() => {
    const caret = caretAfter.current;
    if (caret === null || field.current?.value !== text) return;
    caretAfter.current = null;
    place(caret);
  }, [text, place]);

  const follow = () => {
    const { value, selectionStart } = field.current ?? { value: "", selectionStart: 0 };
    setToken(tokenAt(value, selectionStart));
  };
  const enter = () => setTyping(true);
  const leave = () => {
    setTyping(false);
    setToken(null);
    saveDrafts();
  };
  const put = (value: string, caret: number) => {
    setToken(null);
    // Without a change of the text the caret would wait for the next one, which the user types.
    if (field.current?.value === value) return place(caret);
    caretAfter.current = caret;
    setDraft(tabId, { text: value });
  };
  return { field, token, typing, setToken, follow, enter, leave, put };
}

/** Gives the message to the agent, except for `/resume`: that is a matter of the app. */
function sendMessage(tab: ChatTab, message: Draft): void {
  const wanted = resumeQuery(message.text);
  setDraft(tab.id, { text: "", images: wanted === null ? [] : message.images });
  if (wanted !== null) {
    showConversations(tab, wanted);
    return;
  }
  sendToAgent(tab.id, message).catch(showError);
}

/** Without a question the command stays in the field, and the panel tells how to go on. */
function askBeside(tabId: string, question: string, put: Put): void {
  if (question && draftOf(tabId).images.length > 0) showError(new Error(t().aside.noPictures));
  else if (!askAside(tabId, question)) showError(new Error(t().aside.busy));
  else if (question) setDraft(tabId, { text: "" });
  else put("/btw ", "/btw ".length);
}

type Put = (text: string, caret: number) => void;

/** Files that are dropped on the field or pasted into it. */
function useFiles(tabId: string, field: RefObject<HTMLTextAreaElement | null>, put: Put) {
  const insert = (words: string) => {
    // The user may have gone on typing since the last drawing.
    const { text } = draftOf(tabId);
    const caret = field.current?.selectionStart ?? text.length;
    put(text.slice(0, caret) + words + text.slice(caret), caret + words.length);
  };
  const add = async (files: File[]) => {
    const pictures = await Promise.all(files.filter(isPicture).map(readPicture));
    if (pictures.length > 0) setDraft(tabId, { images: [...draftOf(tabId).images, ...pictures] });
    const mentions = await mentionsOf(
      tabId,
      files.filter((file) => !isPicture(file)),
    );
    if (mentions) insert(mentions);
  };
  const onPaste = (event: ClipboardEvent) => {
    const files = [...event.clipboardData.files];
    if (files.length === 0) return;
    event.preventDefault();
    add(files).catch(showError);
  };
  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    const inside = draggedFiles(event.dataTransfer);
    if (inside.length > 0) insert(inside.map((path) => `${mention(path)} `).join(""));
    else add([...event.dataTransfer.files]).catch(showError);
  };
  return { onPaste, onDrop };
}

/** Pressed alone they do nothing to the text yet. */
const MODIFIERS = ["Alt", "Control", "Meta", "Shift"];

function heldWith({ altKey, ctrlKey, metaKey, shiftKey }: KeyboardEvent): "nothing" | "ctrl" | "other" {
  if (altKey || metaKey || shiftKey) return "other";
  return ctrlKey ? "ctrl" : "nothing";
}

/** Keys for texts that are not in the field: what was sent before, and the one put aside. */
function useOtherTexts(tabId: string, put: Put) {
  const sent = useSent(tabId, put);
  const onKey = (event: KeyboardEvent, isListOpen: boolean): boolean => {
    const { key, code } = event;
    const held = heldWith(event);
    if (held === "ctrl" && code === "KeyS") {
      event.preventDefault();
      // A key that is held down puts the text aside once.
      if (!event.repeat) exchangeShelf(tabId).catch(showError);
      return true;
    }
    if (held !== "nothing") {
      // It may move the caret, and from then on the arrows move it, too.
      if (!MODIFIERS.includes(key)) sent.stop();
      return false;
    }
    const { text, images } = draftOf(tabId);
    if (isListOpen || images.length > 0 || !sent.step(key, text)) return false;
    event.preventDefault();
    return true;
  };
  return { onKey, stop: sent.stop };
}

interface Props {
  info: ChatInfo;
  tab: ChatTab;
  /** The search in the conversation is open. */
  searching: boolean;
}

export function Composer({ info, tab, searching }: Props) {
  const { tabId, status, commands } = info;
  const draft = useDraft(tabId);
  const { text, images } = draft;
  const { waiting, inField } = useWaiting(tabId, draft);
  const { field, token, typing, setToken, follow, enter, leave, put } = useField(tabId, text);
  const [wanted, setMarked] = useState(0);
  const panel = usePanel(tabId, field);
  const others = useOtherTexts(tabId, put);
  const { onPaste, onDrop } = useFiles(tabId, field, put);
  const { choices, old } = useChoices(token, tab, commands);
  // The list may have become shorter.
  const marked = Math.min(wanted, choices.length - 1);
  const working = status === "working" || status === "attention";
  // The user may go on writing, but there is nobody to send it to.
  const isParted = useIsAway(tab.projectId);

  const choose = (choice: Choice) => {
    if (!token || !field.current) return;
    const done = complete(text, field.current.selectionStart, token, choice.value);
    put(done.text, done.caret);
  };
  const isEmpty = !text.trim() && images.length === 0;
  const submit = () => {
    if (isEmpty || isParted) return;
    setToken(null);
    const asked = infoPage(text);
    panel.setPage(asked);
    if (asked) return setDraft(tabId, { text: "" });
    const question = sideQuestion(text, tab.provider);
    if (question !== null) return askBeside(tabId, question, put);
    if (working && resumeQuery(text) !== null) return showError(new Error(t().agents.stillAnswers));
    sendMessage(tab, { text, images });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing || others.onKey(event, choices.length > 0)) return;
    const { sendWith } = settingsNow();
    const sends = event.key === "Enter" && sendsMessage(event, sendWith);
    // Enter alone belongs to the open list first.
    const isForList = (choices.length > 0 || old) && !(sends && sendWith === "ctrlEnter");
    if (isForList && onChoiceKey(event, sendWith === "enter")) return;
    if (sends) {
      event.preventDefault();
      submit();
    }
    // The panel and the search close first; they listen to the key themselves, wherever the focus is.
    if (event.key === "Escape" && working && !panel.isOpen && !searching) send("chatInterrupt", tabId);
  };
  const isWhole = token?.kind === "command" && choices[marked]?.value === text;
  /** Keys that work with the open list; the others go on to the text. */
  const onChoiceKey = (event: KeyboardEvent, enterSends: boolean): boolean => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step) setMarked((marked + step + choices.length) % Math.max(1, choices.length));
    // A command that is typed to its end runs, as in a terminal.
    else if (enterSends && event.key === "Enter" && isWhole) submit();
    else if (event.key === "Enter" || event.key === "Tab") {
      // A moment later the list fits what has been typed.
      if (!old) choose(choices[marked]);
    } else if (event.key === "Escape") setToken(null);
    else return false;
    event.preventDefault();
    return true;
  };
  return (
    <section className={`composer${typing ? " composer--typing" : ""}`} aria-label={t().chat.composer} onDrop={onDrop}>
      <OpenPanel {...{ tab, info, panel, searching }} />
      {choices.length > 0 && <Choices choices={choices} marked={marked} onChoose={choose} />}
      <Waiting {...{ tab, waiting, inField }} onBack={() => field.current?.focus()} />
      <Shelf tabId={tabId} shelf={tab.shelf} />
      <Pictures tabId={tabId} images={images} />
      <textarea
        ref={field}
        className={`composer__text${inField ? " composer__text--waits" : ""}`}
        aria-label={t().chat.message}
        placeholder={inField?.text ?? t().chat.placeholder}
        value={text}
        onChange={(event) => {
          setDraft(tabId, { text: event.target.value });
          follow();
          setMarked(0);
        }}
        onKeyDown={onKeyDown}
        onClick={() => {
          others.stop();
          follow();
        }}
        onFocus={enter}
        onBlur={leave}
        onPaste={onPaste}
      />
      <div className="composer__bar">
        <div className="composer__options">
          <Chooser info={info} tab={tab} />
          <Permissions info={info} provider={tab.provider} />
        </div>
        <TabUsage tab={tab} look="line" />
        <ShelfButton tabId={tabId} isEmpty={!text.trim()} shelf={tab.shelf} />
        <SendButtons
          {...{ tabId, text, working }}
          provider={tab.provider}
          isLeaving={tab.switchTo !== undefined}
          empty={isEmpty || isParted}
          onSend={submit}
        />
      </div>
    </section>
  );
}
