import { connect, createServer, type Server, type Socket } from "node:net";
import { aboutAgent } from "@shared/agents";
import type { NoPages } from "@shared/machines";
import { t } from "@shared/texts";
import type { Tab, TerminalTab } from "@shared/types";

const LOCAL = "127.0.0.1";
/** No browser needs more for one page. A port that leads back to itself, as with a server on this computer, ends here. */
const MOST = 20;
/** A program of this computer answers at once. */
const ANSWER_MS = 500;

/** The next bytes of a connection, once so many are there. */
function take(socket: Socket, length: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const over = () => reject(new Error("The connection has ended."));
    const look = () => {
      const data: Buffer | null = socket.read(length);
      if (data?.length !== length) return;
      socket.off("readable", look);
      socket.off("close", over);
      resolve(data);
    };
    socket.on("readable", look);
    socket.once("close", over);
  });
}

/** Asks the proxy of `ssh` for a port of the server (SOCKS 5, without a login). */
async function reach(far: Socket, port: number): Promise<void> {
  far.write(Buffer.from([5, 1, 0]));
  const [, method] = await take(far, 2);
  if (method !== 0) throw new Error("The proxy wants a login.");
  far.write(Buffer.from([5, 1, 0, 1, ...LOCAL.split(".").map(Number), port >> 8, port & 255]));
  // `ssh` answers with an address of four bytes.
  const [, refused] = await take(far, 10);
  if (refused !== 0) throw new Error("Nothing answers at this port.");
}

/** Joins both, and one ends with the other. */
function join(near: Socket, socks: number, port: number): void {
  const far = connect(socks, LOCAL);
  for (const [one, other] of [
    [near, far],
    [far, near],
  ] as const) {
    one.on("error", () => undefined);
    one.once("close", () => other.destroy());
  }
  reach(far, port).then(
    () => near.pipe(far).pipe(near),
    () => near.destroy(),
  );
}

function answers(port: number, address: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ port, host: address, timeout: ANSWER_MS });
    const done = (does: boolean) => {
      socket.destroy();
      resolve(does);
    };
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
    socket.once("timeout", () => done(false));
  });
}

/** Windows lets two programs listen at one port if one of them names no address, so the other one is looked for first. */
async function listen(server: Server, port: number): Promise<void> {
  const taken = await Promise.all([LOCAL, "::1"].map((address) => answers(port, address)));
  if (taken.includes(true)) throw new Error("Another program answers at this port.");
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, LOCAL, resolve);
  });
}

/** Why no login through the browser is possible on this server now. */
export const whyNotThrough = (name: string, reason: NoPages): string =>
  reason === "forbidden" ? t().machines.loginNotPassed(name) : t().machines.loginNoPort(name);

/** The connection of the server a login is on. */
export interface Line {
  readonly socks: number | undefined;
  readonly noPages: NoPages | undefined;
}

interface Open {
  machineId: string;
  server: Server;
  /** Connections of the browser. */
  sockets: Set<Socket>;
  /** Fails if the port is not to be had. */
  ready: Promise<void>;
  /** The tab has said that it is such a login. Until then the core has not got the word. */
  isSeen: boolean;
}

/**
 * The page of a login gives its answer to a port of the computer the browser is on. While the user logs in on a server in
 * that way, the port here leads to the same one there (ADR-0015). Only a word of the user opens it.
 */
export class LoginPorts {
  private readonly open = new Map<string, Open>();
  private tabs: Tab[] = [];

  /**
   * Closes the ports of the logins that are over. Returns the tabs for the page: a login goes through the browser only as
   * long as its port is open here, whatever the server says, for example after a restart of the app.
   */
  follow(tabs: Tab[]): Tab[] {
    this.tabs = tabs;
    this.endOld();
    return tabs.map((tab) => {
      if (tab.kind !== "terminal" || !tab.next?.byBrowser || this.open.has(tab.id)) return tab;
      const { byBrowser, ...next } = tab.next;
      return { ...tab, next };
    });
  }

  private endOld(): void {
    for (const [tabId, one] of this.open) {
      const tab = this.login(tabId);
      if (tab?.next?.byBrowser) one.isSeen = true;
      else if (!tab || one.isSeen) this.end(tabId);
    }
  }

  async start(tabId: string, machineId: string, name: string, line: Line): Promise<void> {
    const provider = this.login(tabId)?.next?.provider;
    const port = provider && aboutAgent(provider).loginPort;
    if (!port) return;
    const known = this.open.get(tabId);
    if (known) return known.ready;
    if (line.noPages !== undefined) throw new Error(whyNotThrough(name, line.noPages));
    const sockets = new Set<Socket>();
    const server = createServer((near) => {
      const { socks } = line;
      if (socks === undefined) return near.destroy();
      sockets.add(near);
      near.once("close", () => sockets.delete(near));
      join(near, socks, port);
    });
    server.maxConnections = MOST;
    const one: Open = { machineId, server, sockets, isSeen: false, ready: this.begin(tabId, server, port) };
    this.open.set(tabId, one);
    await one.ready;
    this.endOld();
  }

  private async begin(tabId: string, server: Server, port: number): Promise<void> {
    try {
      await listen(server, port);
    } catch {
      if (this.open.get(tabId)?.server === server) this.open.delete(tabId);
      throw new Error(t().machines.loginPortTaken(port));
    }
    // The login may have been given up meanwhile.
    if (this.open.get(tabId)?.server !== server) server.close();
  }

  end(tabId: string): void {
    const one = this.open.get(tabId);
    this.open.delete(tabId);
    if (one?.server.listening) one.server.close();
    // The last page of the agent may still be on its way to the browser.
    for (const socket of one?.sockets ?? []) socket.destroySoon();
  }

  /** The server passes nothing on. Returns whether a login has waited for it. */
  blocked(machineId: string): boolean {
    const waiting = [...this.open].filter(([, one]) => one.machineId === machineId);
    for (const [tabId] of waiting) this.end(tabId);
    return waiting.length > 0;
  }

  close(): void {
    for (const tabId of this.open.keys()) this.end(tabId);
  }

  private login(tabId: string): TerminalTab | undefined {
    const tab = this.tabs.find(({ id }) => id === tabId);
    return tab?.kind === "terminal" && tab.login ? tab : undefined;
  }
}
