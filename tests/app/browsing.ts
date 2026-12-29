import { mkdirSync, writeFileSync } from "node:fs";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { Tab } from "../../src/shared/types";
import { type Stage, until } from "./harness";

/** A web server for a test; the browser of the app takes every name that ends with `.test` for this computer. */
export async function serve(answer: RequestListener): Promise<{ port: number; close(): void }> {
  const server = createServer(answer);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    port: (server.address() as AddressInfo).port,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

/** Tells the server which page it was pressed on. */
export const BUTTON = `<button onclick="fetch('/clicked/' + location.pathname.slice(1))" style="width:200px;height:60px">Buy</button>`;

/**
 * A server with these pages and a start page. `/never` gives no answer, `/nothing` an empty one without a page,
 * `/elsewhere` leads to another program, `/file` is to be saved, and `/late-file` as well, but only after four seconds.
 */
export async function shop(pagesOf: (port: number) => Record<string, string>) {
  /** Name of the computer and path of everything that was asked for. */
  const requests: string[] = [];
  const pages: Record<string, string> = { "/": `<title>Shop</title><body style="margin:0">${BUTTON}` };
  const { port, close } = await serve(({ url = "/", headers }, response) => {
    requests.push(`${headers.host?.split(":")[0]}${url}`);
    if (url.endsWith("file")) response.setHeader("content-disposition", "attachment");
    if (url === "/nothing") return response.writeHead(204).end();
    if (url === "/elsewhere") return response.writeHead(302, { location: "ade-test-none://back" }).end();
    const answer = () => response.writeHead(200, { "content-type": "text/html" }).end(pages[url] ?? "");
    if (url === "/late-file") setTimeout(answer, 4000);
    else if (url !== "/never") answer();
  });
  Object.assign(pages, pagesOf(port));
  return { port, close, requests, local: `http://localhost:${port}/` };
}

/** A profile for `startStage`, so that chats can be opened. */
export function signedIn(home: string): void {
  mkdirSync(join(home, ".claude"));
  writeFileSync(join(home, ".claude", ".credentials.json"), "{}");
}

/** The stand-in for an agent in a chat; it uses the tools it is told to. */
export class Agent {
  private calls = 0;

  constructor(
    private readonly stage: Stage,
    private readonly chat: () => Tab,
  ) {}

  /** Without waiting for the answer. */
  async start(tool: string, input: object = {}): Promise<void> {
    this.calls++;
    await this.stage.call("chatSend", this.chat().id, { text: `browse ${tool} ${JSON.stringify(input)}`, images: [] });
  }

  answer(timeout?: number): Promise<string> {
    const read = async () => {
      const { items } = await this.stage.call("chatOpen", this.chat().id);
      const answers = items.filter((item) => item.type === "text" && /done \w+$/.test(item.text));
      const last = answers.at(-1);
      return answers.length >= this.calls && last?.type === "text" ? last.text : null;
    };
    return until("the answer of the tool", read, timeout);
  }

  async use(tool: string, input: object = {}, timeout?: number): Promise<string> {
    await this.start(tool, input);
    return this.answer(timeout);
  }

  /** The answer has ended, so the page belongs to the user again. */
  async rests(): Promise<void> {
    await until("the end of the answer", async () => (await this.stage.call("browserAgents")).driven.length === 0);
  }
}

interface Seen {
  boxes: string[];
  failures: string[];
}

/** A chat with an agent and a browser tab next to it. */
export class Pair {
  chat!: Tab;
  tab!: Tab;
  readonly agent: Agent;

  constructor(
    private readonly stage: Stage,
    private readonly local: string,
  ) {
    this.agent = new Agent(stage, () => this.chat);
  }

  /** Opens both. From now on no message box comes to the screen, and nothing that goes wrong is lost. */
  async open(): Promise<{ chat: Tab; tab: Tab }> {
    const { stage } = this;
    this.chat = await stage.call("openChat", stage.project.id, {});
    this.tab = await stage.call("openBrowser", stage.project.id, this.local);
    await stage.app.evaluate(({ dialog }) => {
      const seen = globalThis as unknown as Seen;
      seen.boxes = [];
      seen.failures = [];
      dialog.showMessageBox = async (...args: unknown[]) => {
        seen.boxes.push((args.at(-1) as { message: string }).message);
        return { response: 0, checkboxChecked: false };
      };
      process.on("uncaughtException", (error) => seen.failures.push(String(error.stack)));
      process.on("unhandledRejection", (error) => seen.failures.push(String((error as Error)?.stack ?? error)));
    });
    return { chat: this.chat, tab: this.tab };
  }

  readonly button = (name: string) => this.stage.page.getByRole("button", { name, exact: true });

  readonly show = (one: Tab) => this.stage.call("setActiveTab", this.stage.project.id, one.id);

  /** The user opens a page of the server. */
  readonly go = async (path: string, title: string) => {
    await this.stage.call("browserNavigate", this.tab.id, this.local + path);
    await until(title, async () => (await this.stage.call("browserState", this.tab.id))?.title === title);
  };

  /** Runs a script in the page as the user would, by a click of their own. */
  readonly inPage = (script: string) =>
    this.stage.app.evaluate(
      ({ webContents }, [server, code]) => {
        const page = webContents.getAllWebContents().find((contents) => contents.getURL().startsWith(server));
        const late = new Promise((done) => setTimeout(() => done("late"), 5000));
        return Promise.race([page?.mainFrame.executeJavaScript(code, true), late]);
      },
      [this.local, script] as const,
    );

  readonly loaded = () =>
    until("the page", async () => (await this.stage.call("browserState", this.tab.id))?.loading === false);

  /** What Electron would have shown on the screen since the last look. */
  readonly boxes = () => this.stage.app.evaluate(() => (globalThis as unknown as Seen).boxes.splice(0));

  /** Everything that has gone wrong in the process with the window and in the interface. */
  readonly failures = async () => {
    const failures = await this.stage.app.evaluate(() => (globalThis as unknown as Seen).failures);
    return [...failures, ...this.stage.problems];
  };
}

export const refOf = (outline: string, name: string) =>
  Number(outline.match(new RegExp(`\\[(\\d+)\\] "${name}"`))?.[1]);
