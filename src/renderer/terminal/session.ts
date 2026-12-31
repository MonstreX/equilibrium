import { shellEnv } from "@shared/accounts";
import { DEFAULT_SETTINGS } from "@shared/defaults";
import { isServer } from "@shared/env";
import { isReport } from "@shared/reports";
import { terminalFontOf } from "@shared/sections";
import { t } from "@shared/texts";
import type { Settings, Theme } from "@shared/types";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal } from "@xterm/xterm";
import { openWeb } from "../browser/links";
import { onLinux } from "../host";
import { type TerminalAction, terminalAction } from "../keys";
import { isAway } from "../machines";
import { isPicture, readPicture } from "../pictures";
import { ask, bridge, copyText, send, settingsNow, showError, useView } from "../state";
import { fontStack, terminalTheme } from "../theme";
import { Blocks } from "./blocks";
import { linkFiles } from "./files";
import { Placing } from "./placing";
import { type FieldState, Prompt } from "./prompt";
import { linkServers } from "./servers";
import { cleanPaste, clipboardText, hasSeveralLines, plainText, quotePath, unseenPart } from "./text";
import { Turns } from "./turns";

/** Shown output is reported to the main process in portions, not after every line. */
const ACK_STEP = 50_000;

export interface SessionListener {
  running(running: boolean): void;
  search(): void;
  field(state: FieldState): void;
  /** Text for the input field, which takes the focus as well. */
  insert(text: string): void;
  prepend(text: string): void;
  /** What is in the input field. */
  text(): string;
}

const isTextField = (element: Element | null) => element instanceof HTMLTextAreaElement;

function appearance(settings: Settings, theme: Theme) {
  return {
    fontFamily: fontStack(terminalFontOf(settings), DEFAULT_SETTINGS.monoFont),
    fontSize: settings.terminalFontSize,
    lineHeight: settings.lineHeight,
    theme: terminalTheme(theme),
  };
}

let isFast: boolean | undefined;

/** On Linux without a graphics card WebGL is there, too, but it leaves rows of the terminal out. */
function drawsWhole(): boolean {
  if (!onLinux()) return true;
  if (isFast === undefined) {
    const gl = document.createElement("canvas").getContext("webgl2", { failIfMajorPerformanceCaveat: true });
    isFast = gl !== null;
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  }
  return isFast;
}

/** One terminal on the screen, connected to its shell in the main process. */
export class TerminalSession {
  readonly search = new SearchAddon();
  private readonly terminal: Terminal;
  private readonly fitting = new FitAddon();
  private readonly cleanup: (() => void)[] = [];
  private webgl: WebglAddon | undefined;
  /** Position in the output of the shell; null until the first answer of the main process. */
  private shown: number | null = null;
  private early: { data: string; start: number }[] = [];
  private unreported = 0;
  private replaying = false;
  /** The shell has reported a running command, for example an agent that waits for a message. */
  private commandRuns = false;
  /** The user works in this terminal; the panes next to it leave the focus alone. */
  private current = false;
  private readonly turns = new Turns(showError);
  /** The terminal is just being given a pasted text, which it passes on like typed keys. */
  private givesPaste = false;
  /** Enter in the input field waits for a paste. */
  private entered = false;
  /** The server is out of reach, so keys have nowhere to go. */
  private isClosed = false;
  /** What stood in the input field when the output was read anew. */
  private kept = "";
  private readonly prompt: Prompt;
  private readonly blocks: Blocks;
  private readonly placing: Placing;

  constructor(
    private readonly tabId: string,
    private readonly projectId: string,
    private readonly shell: string,
    private readonly host: HTMLElement,
    look: { settings: Settings; theme: Theme },
    private readonly listener: SessionListener,
  ) {
    this.terminal = new Terminal({
      ...appearance(look.settings, look.theme),
      allowProposedApi: true,
      cursorBlink: true,
      scrollback: 10_000,
      // On Linux the programs write to the terminal without a console in between.
      ...(bridge.windowsBuild ? { windowsPty: { backend: "conpty", buildNumber: bridge.windowsBuild } as const } : {}),
      linkHandler: {
        activate: (_, link) => openWeb(link, projectId),
        // The text of such a link may say anything, so the real address is shown.
        hover: (_, link) => {
          this.host.title = link;
        },
        leave: () => {
          this.host.title = "";
        },
      },
    });
    this.terminal.loadAddon(this.fitting);
    this.terminal.loadAddon(this.search);
    this.terminal.loadAddon(new Unicode11Addon());
    this.terminal.loadAddon(new WebLinksAddon((_, link) => openWeb(link, projectId)));
    linkFiles(this.terminal, tabId, projectId);
    linkServers(this.terminal, projectId);
    this.terminal.unicode.activeVersion = "11";
    this.terminal.open(host);
    const { colors } = look.theme;
    this.prompt = new Prompt(this.terminal, tabId, colors, look.settings.commandField, {
      field: (state) => {
        listener.field(state);
        this.placing.place();
      },
      insert: (text) => listener.insert(text),
      prepend: (text) => listener.prepend(text),
      text: () => listener.text(),
      leave: () => {
        if (isTextField(document.activeElement) && this.view?.contains(document.activeElement)) this.terminal.focus();
      },
    });
    this.blocks = new Blocks(this.terminal);
    this.placing = new Placing(this.terminal, host, this.prompt);
    this.connectInput();
    this.connectOutput();
    this.fit();
    void this.attach();
  }

  dispose(): void {
    for (const undo of this.cleanup) undo();
    this.prompt.dispose();
    this.placing.dispose();
    this.terminal.dispose();
  }

  restyle(settings: Settings, theme: Theme): void {
    Object.assign(this.terminal.options, appearance(settings, theme));
    this.prompt.restyle(theme.colors, settings.commandField);
    this.blocks.translate();
    this.fit();
  }

  /** The number of WebGL contexts is limited, so only the visible terminal has one. */
  show(visible: boolean, current: boolean): void {
    this.current = visible && current;
    if (!visible) {
      this.webgl?.dispose();
      this.webgl = undefined;
      return;
    }
    if (!this.webgl && drawsWhole()) {
      try {
        const webgl = new WebglAddon();
        webgl.onContextLoss(() => this.show(false, false));
        this.terminal.loadAddon(webgl);
        this.webgl = webgl;
      } catch (error) {
        console.warn("WebGL is not available, the terminal is drawn without it", error);
      }
    }
    // The user may be typing the name of a tab at this moment.
    if (current && !(document.activeElement instanceof HTMLInputElement)) this.focus();
  }

  focus(): void {
    if (this.prompt.isOpen) this.listener.insert("");
    else this.terminal.focus();
  }

  fit(): void {
    if (this.host.clientWidth === 0 || this.host.clientHeight === 0) return;
    this.fitting.fit();
    this.placing.place();
  }

  /** The element of the input field; its height moves the output. */
  readonly setField = (field: HTMLElement | null): void => this.placing.setField(field);

  /**
   * The connection to the server is cut, or it is back. Its core has forgotten this window then and tells the whole
   * output once more.
   */
  part(isAway: boolean): void {
    if (isAway === this.isClosed) return;
    this.isClosed = isAway;
    if (isAway) return;
    this.shown = null;
    // What is typed from now on waits for the new output.
    this.turns.add(() => this.attach(true));
  }

  /** The field has come; it takes the keys from the terminal, but not from the name of a tab. Returns its text. */
  fieldShown(): string {
    const text = this.kept + this.prompt.shown();
    this.kept = "";
    if (!this.prompt.isOpen) return "";
    const { activeElement } = document;
    const free = !activeElement || activeElement === document.body || activeElement === this.terminal.textarea;
    if (this.current && free) this.listener.insert("");
    return text;
  }

  /** Enter in the input field. A paste that is still on its way into the field comes first. */
  submit(text: () => string): void {
    if (this.isClosed) return;
    if (!this.turns.isBusy) {
      this.prompt.submit(text());
      return;
    }
    this.entered = true;
    // What is typed after this Enter does not belong to its command: the terminal keeps it in its turn.
    this.terminal.focus();
    this.turns.add(() => {
      this.entered = false;
      this.prompt.submit(text());
    });
  }

  press(key: "cancel" | "clear" | "leave"): void {
    if (this.isClosed) return;
    send("termPress", this.tabId, key);
  }

  openSearch(): void {
    this.listener.search();
  }

  scrollPages(pages: number): void {
    this.terminal.scrollPages(pages);
  }

  /** `text`: what the browser has told of the clipboard together with the key. */
  pasteClipboard(text?: string): void {
    if (this.isClosed) return;
    this.turns.add(async () => {
      await this.paste(text);
      // The field has taken the focus with the text.
      if (this.entered) this.terminal.focus();
    });
  }

  private get view(): Element | null {
    return this.host.closest(".terminal-view");
  }

  /** A server does not reach the files of this computer, so pictures are saved there and the others are refused. */
  async pasteFiles(files: File[]): Promise<void> {
    const pictures = isServer(shellEnv(this.shell)) ? files.filter(isPicture) : [];
    const save = async (file: File) => bridge.invoke("saveImage", this.tabId, await readPicture(file));
    const saved = await Promise.all(pictures.map(save));
    if (saved.length > 0) this.pastePaths(saved);
    const others = files.filter((file) => !pictures.includes(file));
    const paths = others.map((file) => bridge.pathOf(file)).filter(Boolean);
    if (paths.length > 0) this.pastePaths(await bridge.invoke("translatePaths", this.tabId, paths));
  }

  /** Files of the project's tree, given by their paths inside the project. */
  async pasteProjectFiles(paths: string[]): Promise<void> {
    this.pastePaths(await bridge.invoke("projectPathsFor", this.tabId, paths));
  }

  private pastePaths(paths: string[]): void {
    this.insert(paths.map((path) => quotePath(this.shell, path)).join(" "));
    this.focus();
  }

  /** Text for the command or for the program that runs. */
  private insert(text: string): void {
    if (this.prompt.isOpen) this.listener.insert(text);
    else this.givePaste(text);
  }

  private givePaste(text: string): void {
    this.givesPaste = true;
    this.terminal.paste(text);
    this.givesPaste = false;
  }

  private async attach(isAgain = false): Promise<void> {
    const { cols, rows } = this.terminal;
    try {
      const reply = await bridge.invoke("termAttach", this.tabId, { cols, rows });
      if (isAgain) this.beginAnew();
      this.replaying = reply.replay;
      const isWritten = new Promise<void>((done) =>
        this.terminal.write(reply.data, () => {
          this.replaying = false;
          this.prompt.replayed();
          done();
        }),
      );
      this.shown = reply.end;
      for (const { data, start } of this.early) this.write(data, start);
      this.early = [];
      this.listener.running(reply.running);
      // The size may have changed while the shell was starting.
      send("termResize", this.tabId, this.terminal.cols, this.terminal.rows);
      await isWritten;
    } catch (error) {
      // It is attached when the connection is back.
      if (!isAway(this.projectId)) showError(error);
    }
  }

  private beginAnew(): void {
    if (this.prompt.isOpen) this.kept = this.listener.text();
    this.terminal.reset();
    this.unreported = 0;
    this.noShell();
    this.prompt.replays();
    this.placing.reset();
  }

  private write(data: string, start: number): void {
    if (this.shown === null) {
      this.early.push({ data, start });
      return;
    }
    const fresh = unseenPart(data, start, this.shown);
    this.shown = Math.max(this.shown, start + data.length);
    this.terminal.write(fresh, () => {
      this.unreported += data.length;
      if (this.unreported < ACK_STEP) return;
      send("termAck", this.tabId, this.unreported);
      this.unreported = 0;
    });
  }

  private connectOutput(): void {
    this.cleanup.push(
      bridge.on("termData", ({ tabId, data, start }) => {
        if (tabId === this.tabId) this.write(data, start);
      }),
      bridge.on("termReset", ({ tabId }) => {
        if (tabId !== this.tabId) return;
        this.terminal.reset();
        this.shown = 0;
        this.noShell();
        this.placing.reset();
        this.listener.running(true);
        // A saved command starts without knowing the size.
        send("termResize", this.tabId, this.terminal.cols, this.terminal.rows);
      }),
      bridge.on("termExit", ({ tabId }) => {
        if (tabId !== this.tabId) return;
        this.noShell();
        this.listener.running(false);
      }),
    );
    this.terminal.parser.registerOscHandler(133, (mark) => {
      const [letter, ...args] = mark.split(";");
      this.commandRuns = letter === "C";
      if (this.prompt.mark(letter, args)) this.blocks.mark(letter, args, this.prompt.top, this.replaying);
      return true;
    });
    this.terminal.parser.registerOscHandler(52, (payload) => {
      const text = this.replaying ? null : clipboardText(payload);
      if (text !== null) copyText(text);
      return true;
    });
  }

  private noShell(): void {
    this.prompt.reset();
    this.blocks.reset();
  }

  private connectInput(): void {
    this.terminal.onData((data) => {
      // While old output is written, the terminal also answers questions of programs that have long ended.
      if (this.isClosed || (this.replaying && (!this.turns.isBusy || data.includes("\u001b")))) return;
      if (isReport(data)) send("termWrite", this.tabId, data);
      else if (this.turns.isBusy && !this.givesPaste) this.turns.add(() => this.typed(data));
      else this.typed(data);
    });
    this.terminal.onResize(({ cols, rows }) => {
      if (this.shown !== null) send("termResize", this.tabId, cols, rows);
    });
    this.terminal.attachCustomKeyEventHandler((event) => {
      const action = terminalAction(event, this.terminal.hasSelection());
      if (!action) return true;
      event.preventDefault();
      if (event.type === "keydown") this.act(action);
      return false;
    });
    this.copySelected();
    // The output stands at the bottom, and a click into the empty area above it must not take the keys away.
    const onPress = (event: MouseEvent) => {
      if (event.target !== this.host) return;
      event.preventDefault();
      this.focus();
    };
    this.host.addEventListener("mousedown", onPress);
    this.cleanup.push(() => this.host.removeEventListener("mousedown", onPress));
    // Shift+Insert and other ways to paste go through the same checks as Ctrl+V.
    const onPaste = (event: ClipboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      this.pasteClipboard(event.clipboardData?.getData("text/plain"));
    };
    this.host.addEventListener("paste", onPaste, { capture: true });
    this.cleanup.push(() => this.host.removeEventListener("paste", onPaste, { capture: true }));
  }

  private typed(data: string): void {
    if (this.prompt.hold(data)) return;
    // The focus was in the output, for example after a selection there.
    if (this.prompt.isOpen) {
      this.listener.insert(plainText(data));
      return;
    }
    this.prompt.wasTyped();
    send("termWrite", this.tabId, data);
  }

  /** What has been selected with the mouse is copied when the button is released, wherever this happens. */
  private copySelected(): void {
    const place = () => JSON.stringify(this.terminal.getSelectionPosition());
    const pressed = ({ button }: MouseEvent) => {
      if (button !== 0) return;
      const before = place();
      let cleared = false;
      // The terminal handles a press and a release after these listeners, hence the timers.
      setTimeout(() => {
        cleared = place() !== before;
      });
      const released = () => {
        // A program that uses the mouse gets the click, and an older selection stays as it was.
        if (!cleared && place() === before) return;
        const text = this.terminal.getSelection();
        if (text.trim() && settingsNow().copyOnSelect) copyText(text);
      };
      window.addEventListener("mouseup", () => setTimeout(released), { once: true, capture: true });
    };
    // The terminal keeps a press with Shift to itself while a program uses the mouse.
    this.host.addEventListener("mousedown", pressed, { capture: true });
    this.cleanup.push(() => this.host.removeEventListener("mousedown", pressed, { capture: true }));
  }

  private act(action: TerminalAction): void {
    if (action === "search") this.listener.search();
    else if (action === "paste") this.pasteClipboard();
    else if (this.terminal.hasSelection()) {
      copyText(this.terminal.getSelection());
      this.terminal.clearSelection();
    }
  }

  private async paste(given?: string): Promise<void> {
    const text = cleanPaste(given ?? (await bridge.invoke("clipboardRead")));
    if (text && this.prompt.isOpen) {
      this.listener.insert(text.replace(/\r\n?/g, "\n"));
      return;
    }
    if (text) {
      this.prompt.wasTyped();
      if (hasSeveralLines(text) && !this.programRuns() && !(await this.confirmLines(text))) return;
      this.givePaste(text);
      return;
    }
    const image = await bridge.invoke("clipboardImage");
    if (image) this.insert(quotePath(this.shell, await bridge.invoke("saveImage", this.tabId, image)));
  }

  /** A program or an agent takes several lines as text; a plain shell would run them. */
  private programRuns(): boolean {
    if (this.commandRuns || this.terminal.buffer.active.type === "alternate") return true;
    return useView.getState().tabStates[this.tabId] === "working";
  }

  private async confirmLines(text: string): Promise<boolean> {
    if (!settingsNow().pasteWarning) return true;
    const lines = text.trimEnd().split(/\r?\n|\r/);
    const preview = lines.length > 8 ? [...lines.slice(0, 8), "…"] : lines;
    return ask({ title: t().terminal.pasteTitle(lines.length), text: preview.join("\n"), action: t().terminal.paste });
  }
}
