import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BrowserAgents } from "../../src/main/browser/agents";
import { Control } from "../../src/main/browser/control";
import type { Order, Report } from "../../src/main/browser/orders";
import { place } from "./stage";

const here = place();
/** The page as the process with the window would have it. */
const page = { site: null as string | null, frames: [] as string[], secret: "the text of the page" };
let control: Control;
let agents: BrowserAgents;
const clients: Client[] = [];
/** What the page does with an action that was let through. */
const work = vi.fn(async (_order: Omit<Order, "id">): Promise<Partial<Report>> => ({ answer: page.secret }));

async function ask(order: Omit<Order, "id">): Promise<Report> {
  const strange = [page.site, ...(order.command.do === "look" ? [] : page.frames)].find(
    (site) => site !== null && order.sites !== undefined && !order.sites.includes(site),
  );
  if (strange) return { site: page.site, about: "", needs: strange };
  if (order.command.do === "look") return { site: page.site, about: "" };
  const result = await work(order);
  return { site: page.site, about: "URL: here", ...result };
}

async function connect(agentId = "agent"): Promise<Client> {
  const [mine, its] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1" });
  await Promise.all([agents.server(agentId).connect(its), client.connect(mine)]);
  clients.push(client);
  return client;
}

async function use(client: Client, name: string, input: object = {}): Promise<string> {
  const { content } = await client.callTool({ name, arguments: { ...input } });
  return (content as { text?: string; type: string }[]).map(({ text, type }) => text ?? type).join("\n");
}

beforeEach(() => {
  vi.clearAllMocks();
  page.site = null;
  page.frames = [];
  control = new Control(here.store, { changed: () => undefined, waits: () => undefined });
  agents = new BrowserAgents(here.store, { ask }, control, () => "browser tab");
});
afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()));
});

it("works on the user's own computer without a question", async () => {
  const client = await connect();
  expect(await use(client, "open", { url: "localhost:3000" })).toContain("URL: here");
  expect(work.mock.calls[0][0]).toEqual({
    ...{ tabId: "browser tab", sites: undefined },
    command: { do: "open", url: "http://localhost:3000/" },
  });
  expect(await use(client, "read")).toContain(page.secret);
  expect(control.driven()).toEqual(["browser tab"]);
  expect(await use(client, "open", { url: "file:///C:/a" })).toContain("not the address of a web page");
});

it("marks only the tools that change nothing", async () => {
  const { tools } = await (await connect()).listTools();
  const looks = tools.filter(({ annotations }) => annotations?.readOnlyHint).map(({ name }) => name);
  expect(looks).toEqual(["read", "screenshot", "console", "requests"]);
  expect(tools.map(({ name }) => name)).toEqual(expect.arrayContaining(["open", "click", "type", "evaluate"]));
});

it("does not open another site before the user has allowed it", async () => {
  const client = await connect();
  const answer = use(client, "open", { url: "example.com" });
  await vi.waitFor(() => expect(control.requests()).toHaveLength(1));
  expect(work).not.toHaveBeenCalled();
  control.answer(control.requests()[0].id, "deny");
  expect(await answer).toContain("has not allowed the browser to be used on example.com");
  expect(work).not.toHaveBeenCalled();
});

it("tells nothing of a page that an action has led to until it is allowed", async () => {
  const client = await connect();
  work.mockImplementationOnce(async () => {
    page.site = "evil.com";
    return { answer: "Clicked." };
  });
  const clicked = use(client, "click", { ref: 1 });
  await vi.waitFor(() => expect(control.requests()).toMatchObject([{ site: "evil.com" }]));
  control.answer(control.requests()[0].id, "deny");
  expect(await clicked).not.toContain("Clicked.");
  // Neither does the next action.
  expect(await use(client, "read")).toContain("has not allowed");
  expect(work).toHaveBeenCalledTimes(1);
});

it("does not tell the words of a failure on such a page either", async () => {
  const client = await connect();
  work.mockImplementationOnce(async () => {
    page.site = "evil.com";
    return { failure: "secret words" };
  });
  const failed = use(client, "evaluate", { code: "x" });
  await vi.waitFor(() => expect(control.requests()).toHaveLength(1));
  control.answer(control.requests()[0].id, "deny");
  expect(await failed).not.toContain("secret words");
  page.site = null;
  work.mockResolvedValueOnce({ failure: "x is not defined" });
  expect(await use(client, "evaluate", { code: "x" })).toContain("x is not defined");
});

it("asks anew if the page has gone to another site while the user was thinking", async () => {
  const client = await connect();
  page.site = "first.com";
  const answer = use(client, "read");
  await vi.waitFor(() => expect(control.requests()).toMatchObject([{ site: "first.com" }]));
  page.site = "second.com";
  control.answer(control.requests()[0].id, "once");
  await vi.waitFor(() => expect(control.requests()).toMatchObject([{ site: "second.com" }]));
  expect(work).not.toHaveBeenCalled();
  control.answer(control.requests()[0].id, "once");
  expect(await answer).toContain(page.secret);
});

it("ends an action at once when the user takes the control", async () => {
  const client = await connect();
  work.mockImplementationOnce(() => new Promise(() => undefined));
  const answer = use(client, "evaluate", { code: "for (;;);" });
  await vi.waitFor(() => expect(work).toHaveBeenCalled());
  control.take("browser tab");
  expect(await answer).toContain("The user has taken control");
  expect(await use(client, "read")).toContain("The user has taken control");
  // The agent may go on by itself, for example when something it has started ends.
  control.endTurn("agent");
  expect(await use(client, "read")).toContain("The user has taken control");
  control.userWrote("agent");
  expect(await use(client, "read")).toContain(page.secret);
});

it("asks about the sites in the frames an action touches, one after another", async () => {
  const client = await connect();
  page.frames = ["shop.com", "bank.com"];
  const answer = use(client, "screenshot");
  for (const site of page.frames) {
    await vi.waitFor(() => expect(control.requests()).toMatchObject([{ site }]));
    expect(work).not.toHaveBeenCalled();
    control.answer(control.requests()[0].id, "once");
  }
  expect(await answer).toContain(page.secret);
  expect(work.mock.calls[0][0].sites).toEqual(["known.com", "shop.com", "bank.com"]);
});

it("does not let an agent wait for a question to another one", async () => {
  const [one, two] = [await connect(), await connect("other")];
  page.site = "first.com";
  const waiting = use(one, "read");
  await vi.waitFor(() => expect(control.requests()).toHaveLength(1));
  page.site = null;
  expect(await use(two, "read")).toContain(page.secret);
  expect(control.requests()).toHaveLength(1);
  control.answer(control.requests()[0].id, "deny");
  expect(await waiting).toContain("has not allowed");
});

it("takes the question back when the agent does not wait any more", async () => {
  const client = await connect();
  const stop = new AbortController();
  const call = client.callTool({ name: "open", arguments: { url: "example.com" } }, undefined, { signal: stop.signal });
  await vi.waitFor(() => expect(control.requests()).toHaveLength(1));
  stop.abort();
  await expect(call).rejects.toThrow();
  await vi.waitFor(() => expect(control.requests()).toEqual([]));
  expect(work).not.toHaveBeenCalled();
  // Nobody has refused the site, so the next time the user is asked again.
  const again = use(client, "open", { url: "example.com" });
  await vi.waitFor(() => expect(control.requests()).toHaveLength(1));
  control.answer(control.requests()[0].id, "once");
  expect(await again).toContain("URL: here");
});

it("lets the agents of a project act one after another", async () => {
  const [one, two] = [await connect(), await connect("other")];
  let finish: () => void = () => undefined;
  work.mockImplementationOnce(() => new Promise((done) => (finish = () => done({ answer: "first" }))));
  const first = use(one, "read");
  await vi.waitFor(() => expect(work).toHaveBeenCalledTimes(1));
  const second = use(two, "read");
  await new Promise((done) => setTimeout(done, 20));
  expect(work).toHaveBeenCalledTimes(1);
  finish();
  expect(await first).toContain("first");
  expect(await second).toContain(page.secret);
});

it("refuses an agent that still has the tools when the user has turned them off", async () => {
  const client = await connect();
  here.store.update((state) => (state.settings.agentBrowser = false));
  expect(await use(client, "read")).toContain("turned the browser off");
  expect(work).not.toHaveBeenCalled();
});
