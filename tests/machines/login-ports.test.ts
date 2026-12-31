import { type AddressInfo, connect, createServer, type Server, type Socket } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Line, LoginPorts } from "../../src/main/machines/login-ports";
import type * as Agents from "../../src/shared/agents";
import type { Tab, TerminalTab } from "../../src/shared/types";

const known = vi.hoisted(() => ({ port: 0 }));
vi.mock("../../src/shared/agents", async (load) => {
  const agents = await load<typeof Agents>();
  const aboutAgent: typeof agents.aboutAgent = (id) => ({
    ...agents.aboutAgent(id),
    loginPort: id === "codex" ? known.port : undefined,
  });
  return { ...agents, aboutAgent };
});

const servers: Server[] = [];
const listen = (server: Server, port = 0, address = "127.0.0.1") =>
  new Promise<number>((resolve) => {
    servers.push(server);
    server.listen(port, address, () => resolve((server.address() as AddressInfo).port));
  });
const bytes = (socket: Socket) => new Promise<Buffer>((resolve) => socket.once("data", resolve));

/** Stands for `ssh -D`: says what it was asked for, and then everything back that it hears. */
const asked: number[][] = [];
let refuses = false;
const proxy = () =>
  createServer(async (socket) => {
    socket.on("error", () => undefined);
    expect([...(await bytes(socket))]).toEqual([5, 1, 0]);
    socket.write(Buffer.from([5, 0]));
    asked.push([...(await bytes(socket))]);
    // In two parts, as a network may bring it, and with the first words of the server behind it.
    socket.write(Buffer.from([5, refuses ? 1 : 0, 0]));
    setTimeout(() => {
      if (refuses) return socket.end();
      socket.write(Buffer.concat([Buffer.from([1, 0, 0, 0, 0, 0, 0]), Buffer.from("hello ")]));
      socket.pipe(socket);
    }, 5);
  });

/** What comes back through the port of the login, until the connection ends or enough is there. */
const through = (text: string) =>
  new Promise<string>((resolve, reject) => {
    let heard = "";
    const socket = connect(known.port, "127.0.0.1", () => socket.write(text));
    socket.on("data", (data) => {
      heard += data;
      if (heard.endsWith(text)) socket.destroy();
    });
    socket.once("error", reject);
    socket.once("close", () => resolve(heard));
  });

const login = (byBrowser?: boolean, more: Partial<TerminalTab> = {}): Tab[] => [
  {
    ...{ id: "t", projectId: "p", kind: "terminal", title: "Login", shell: "ssh:m", login: true },
    next: { provider: "codex", view: "chat", ...(byBrowser === undefined ? {} : { byBrowser }) },
    ...more,
  },
];

let ports: LoginPorts;
let line: Line;
const start = () => ports.start("t", "m", "Box", line);
const isClosed = () => vi.waitFor(() => expect(through("x")).rejects.toThrow("ECONNREFUSED"));

beforeEach(async () => {
  asked.length = 0;
  refuses = false;
  const free = createServer();
  known.port = await listen(free);
  await new Promise((done) => free.close(done));
  line = { socks: await listen(proxy()), noPages: undefined };
  ports = new LoginPorts();
  ports.follow(login());
});
afterEach(() => {
  ports.close();
  for (const server of servers.splice(0)) server.close();
});

describe("the port of a login on a server", () => {
  it("leads to the same port there", async () => {
    await start();
    expect(await through("the answer")).toBe("hello the answer");
    expect(asked).toEqual([[5, 1, 0, 1, 127, 0, 0, 1, known.port >> 8, known.port & 255]]);
  });

  it("ends a connection that nobody takes there, and stays for the next one", async () => {
    await start();
    refuses = true;
    expect(await through("x")).toBe("");
    refuses = false;
    expect(await through("again")).toBe("hello again");
  });

  it("goes on after the server has got another connection, and leads nowhere without one", async () => {
    let socks: number | undefined;
    line = {
      get socks() {
        return socks;
      },
      noPages: undefined,
    };
    await start();
    expect(await through("x").catch(() => "")).toBe("");
    socks = await listen(proxy());
    expect(await through("back")).toBe("hello back");
  });

  it("is open until the login is over, but not closed before the core has got the word", async () => {
    await start();
    ports.follow(login());
    expect(await through("x")).toBe("hello x");
    ports.follow(login(true));
    ports.follow(login(true));
    expect(await through("x")).toBe("hello x");
    ports.follow(login(false));
    await isClosed();
  });

  it.each<[string, Tab[]]>([
    ["the tab is closed", []],
    ["the session is not wanted any more", login(true, { next: undefined })],
    ["the login was given up", login(true, { login: undefined })],
  ])("is closed when %s", async (_why, tabs) => {
    await start();
    ports.follow(login(true));
    ports.follow(tabs);
    await isClosed();
  });

  it("is not opened by a word of the server alone", async () => {
    ports.follow(login(true));
    await isClosed();
  });

  it("is not there for an agent without such a page, or a tab without a login", async () => {
    ports.follow(login(undefined, { next: { provider: "claude", view: "chat" } }));
    await start();
    ports.follow(login(undefined, { login: undefined }));
    await start();
    await isClosed();
  });

  it.each(["127.0.0.1", "0.0.0.0", "::1"])("says so if another program has it at %s", async (address) => {
    await listen(createServer(), known.port, address);
    await expect(start()).rejects.toThrow(`needs port ${known.port}`);
    expect(ports.follow(login(true))).toEqual(login());
  });

  it("is opened once by two words of the user, and not at all if the login is given up meanwhile", async () => {
    expect(await Promise.all([start(), start()])).toEqual([undefined, undefined]);
    expect(await through("x")).toBe("hello x");
    ports.end("t");
    await isClosed();
    const late = start();
    ports.end("t");
    await late;
    await isClosed();
  });

  it("takes the connections with it that are still there", async () => {
    await start();
    const socket = connect(known.port, "127.0.0.1", () => socket.write("x"));
    const closed = new Promise((resolve) => socket.once("close", resolve));
    await bytes(socket);
    ports.end("t");
    socket.resume();
    await closed;
  });

  it("shows the page a login through the browser only while the port is open", async () => {
    // The app was started anew, and the login on the server has gone on.
    expect(ports.follow(login(true))).toEqual(login());
    await start();
    expect(ports.follow(login(true))).toEqual(login(true));
    ports.end("t");
    expect(ports.follow(login(true))).toEqual(login());
  });

  it("says so if the server passes nothing on, also when that turns out later", async () => {
    await expect(ports.start("t", "m", "Box", { ...line, noPages: "forbidden" })).rejects.toThrow("Box passes no");
    await expect(ports.start("t", "m", "Box", { ...line, noPages: "port" })).rejects.toThrow("No free port");
    await start();
    expect(ports.blocked("other")).toBe(false);
    expect(ports.blocked("m")).toBe(true);
    await isClosed();
    expect(ports.blocked("m")).toBe(false);
  });
});
