import { connect, createServer, type Server, type Socket } from "node:net";
import { aboutAgent } from "@shared/agents";
import { t } from "@shared/texts";
import type { Tab, TerminalTab } from "@shared/types";

const LOCAL = "127.0.0.1";
/** No browser needs more for one page. A port that leads back to itself, as with a server on this computer, ends here. */
const MOST = 20;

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

function listen(port: number, socks: () => number | undefined): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = createServer((near) => {
      const proxy = socks();
      if (proxy === undefined) near.destroy();
      else join(near, proxy, port);
    });
    server.maxConnections = MOST;
    server.once("error", reject);
    server.listen(port, LOCAL, () => resolve(server));
  });
}

/** The connection of the server a login is on. */
export interface Line {
  readonly socks: number | undefined;
  readonly noPages: string | undefined;
}

interface Open {
  machineId: string;
  server: Server;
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

  /** Closes the ports of the logins that are over. */
  follow(tabs: Tab[]): void {
    this.tabs = tabs;
    for (const [tabId, one] of this.open) {
      const tab = this.login(tabId);
      if (tab?.next?.byBrowser) one.isSeen = true;
      else if (!tab || one.isSeen) this.end(tabId);
    }
  }

  async start(tabId: string, machineId: string, name: string, line: Line): Promise<void> {
    const provider = this.login(tabId)?.next?.provider;
    const port = provider && aboutAgent(provider).loginPort;
    if (!port || this.open.has(tabId)) return;
    if (line.noPages !== undefined) throw new Error(t().machines.loginNotPassed(name));
    const server = await listen(port, () => line.socks).catch(() => {
      throw new Error(t().machines.loginPortTaken(port));
    });
    this.open.set(tabId, { machineId, server, isSeen: false });
    // It may have been closed meanwhile.
    this.follow(this.tabs);
  }

  end(tabId: string): void {
    this.open.get(tabId)?.server.close();
    this.open.delete(tabId);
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
