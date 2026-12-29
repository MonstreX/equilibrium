import assert from "node:assert/strict";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import type { Tab } from "../../src/shared/types";
import { BUTTON, Pair, refOf, shop, signedIn } from "./browsing";
import { startStage, until } from "./harness";

/** Pages that are difficult: with frames of other sites, with unsaved input, crashed or silent ones. */
/** A page of the shop leads itself to a document it has made, as previews and viewers do. */
const made = (port: number, kind: string) => {
  const call = (what: string) => `fetch('http://shop.test:${port}/${what}/${kind}')`;
  const html = `<body style="margin:0;background:#0a0" onload="${call("private")}; setInterval(() => field.focus(), 200)">
    <button onclick="${call("clicked")}" style="width:200px;height:60px">Buy</button>
    <button onclick="location = 'data:text/html,' + encodeURIComponent(document.documentElement.outerHTML + 'next')"
      style="position:absolute;left:210px;top:0;width:80px;height:60px">Next</button>
    <input id="field" oninput="${call("typed")}">`;
  const address = {
    data: "'data:text/html,' + encodeURIComponent(html)",
    blob: "URL.createObjectURL(new Blob([html], { type: 'text/html' }))",
  }[kind];
  return `<script>const html = ${JSON.stringify(html)}; location = ${address};</script>`;
};
const around = (port: number, kind: string) => `<title>With</title><body style="margin:0">${BUTTON}
  <iframe src="http://shop.test:${port}/${kind}" width="300" height="100"
    style="position:absolute;left:0;top:200px;border:0"></iframe>`;
const server = await shop((port) => ({
  "/inner": `<body style="margin:0;background:#0a0">${BUTTON}<input>`,
  "/blob": made(port, "blob"),
  "/data": made(port, "data"),
  "/with-blob": around(port, "blob"),
  "/with-data": around(port, "data"),
  "/out": `<title>Out</title><body style="margin:0">
      <button onclick="location = 'http://shop.test:${port}/signed-out'" style="width:200px;height:60px">Sign out</button>`,
  "/signed-out": `<script>document.cookie = "sid=secret"; location = "about:blank"</script>`,
  "/frames": `<title>Frames</title><body style="margin:0">${BUTTON}
      <iframe src="http://shop.test:${port}/inner" width="300" height="100"
        style="position:absolute;left:0;top:200px;border:0"></iframe>`,
  "/nested": `<title>Nested</title><body style="margin:0">
      <iframe src="http://shop.test:${port}/outer" width="300" height="100"></iframe>`,
  // An editor within a page of its own that has no address.
  "/outer": `<iframe srcdoc="<input oninput=&quot;parent.fetch('/typed/' + this.value)&quot;>"></iframe><script>
      setInterval(() => frames[0].document.querySelector("input").focus(), 200);
      fetch("/account?token=abc"); console.log("secret of the shop"); location.hash = "token=abc"</script>`,
  "/pay": `<title>Pay</title><body style="margin:0"><input aria-label="Name"
      oninput="document.querySelector('iframe').focus()">
      <iframe src="http://shop.test:${port}/inner" width="300" height="100"></iframe>`,
  "/hang": `<title>Hang</title><body style="margin:0"><button onclick="setTimeout(() => { for (;;); }, 1500)">Later</button>
      <button onclick="setTimeout(() => { for (;;); }, 50)">Soon</button><button onclick="for (;;);">Now</button>`,
  "/leave": `<title>Leave</title><body style="margin:0"><input style="width:200px;height:60px">
      <script>addEventListener("beforeunload", (event) => event.preventDefault())</script>`,
}));
const { port, requests, local: LOCAL } = server;
afterAll(() => server.close());

const stage = await startStage("browser-frames", signedIn);
let chat: Tab;
let tab: Tab;
const pair = new Pair(stage, LOCAL);
const { agent, boxes, button, go, inPage, loaded, show } = pair;
/** The user is asked about the shop and does not allow it. */
const refused = async (tool: string, input: object = {}) => {
  await agent.start(tool, input);
  await stage.page.getByRole("list", { name: "Requests of agents" }).getByText("shop.test").waitFor();
  await button("Deny").click();
  expect(await agent.answer()).toContain("has not allowed");
};

const answerLeaving = (answer: number) =>
  stage.app.evaluate(({ dialog }, choice) => {
    dialog.showMessageBoxSync = (...args: unknown[]) => {
      (globalThis as unknown as { boxes: string[] }).boxes.push((args.at(-1) as { message: string }).message);
      return choice;
    };
  }, answer);
beforeAll(async () => {
  ({ chat, tab } = await pair.open());
});
beforeEach(async () => {
  await show(chat);
});

it("asks about another site inside of a frame before the agent sees it or acts there", async () => {
  const question = stage.page.getByRole("list", { name: "Requests of agents" }).getByText("shop.test");
  await agent.use("open", { url: `${LOCAL}frames` });
  // What belongs to the page itself needs no question.
  await agent.use("click", { ref: refOf(await agent.use("read"), "Buy") });
  await until("the click", async () => requests.includes("localhost/clicked/frames"));
  await agent.start("screenshot");
  await question.waitFor();
  await button("Deny").click();
  expect(await agent.answer()).toContain("has not allowed the browser to be used on shop.test");
  await agent.start("click", { x: 50, y: 230 });
  await question.waitFor();
  await button("Deny").click();
  expect(await agent.answer()).toContain("has not allowed");
  // Keys go where the focus is, and a script can put it there.
  await agent.use("evaluate", { code: "document.querySelector('iframe').focus()" });
  await agent.start("type", { text: "secret" });
  await question.waitFor();
  await button("Deny").click();
  expect(await agent.answer()).toContain("has not allowed");
  expect(requests).not.toContain("shop.test/clicked/inner");
  await agent.start("click", { x: 50, y: 230 });
  await button("Allow until the end of the answer").click();
  expect(await agent.answer()).toContain("Clicked.");
  await until("the click in the frame", async () => requests.includes("shop.test/clicked/inner"));
});

it("asks also when the focus is deeper inside of the other site", async () => {
  await agent.use("open", { url: `${LOCAL}nested` });
  await until("the frame", async () => requests.includes("shop.test/account?token=abc"));
  await agent.use("evaluate", { code: "document.querySelector('iframe').focus()" });
  await until("the focus in the inner frame", () =>
    stage.app.evaluate(({ webContents }, url) => {
      const page = webContents.getAllWebContents().find((contents) => contents.getURL() === url);
      return page?.focusedFrame?.url === "about:srcdoc";
    }, `${LOCAL}nested`),
  );
  for (const [tool, input] of [
    ["type", { text: "secret" }],
    ["press", { key: "b" }],
  ] as const) {
    await refused(tool, input);
  }
  expect(requests.filter((one) => one.includes("/typed/"))).toEqual([]);
});

it.each(["blob", "data"])("asks about a document the other site has made itself: %s", async (kind) => {
  await agent.use("open", { url: `${LOCAL}with-${kind}` });
  await until("the document", async () => requests.includes(`shop.test/private/${kind}`));
  await agent.use("click", { ref: refOf(await agent.use("read"), "Buy") });
  await until("the click", async () => requests.includes(`localhost/clicked/with-${kind}`));
  await agent.use("evaluate", { code: "document.querySelector('iframe').focus()" });
  await stage.page.waitForTimeout(500);
  await refused("click", { x: 50, y: 230 });
  await refused("screenshot");
  await refused("type", { text: "secret" });
  expect(requests).not.toContain(`shop.test/clicked/${kind}`);
  expect(requests).not.toContain(`shop.test/typed/${kind}`);
  expect(await agent.use("read")).toMatch(/Open their addresses to read it: (http:\/\/)?shop\.test:\d+$/m);
  expect(await agent.use("requests")).not.toContain("private");
  // A `blob:` ends with the page that has made it.
  if (kind === "blob") return;
  // From the history the document comes back without that page.
  const count = () => requests.filter((one) => one === `shop.test/private/${kind}`).length;
  const before = count();
  await agent.use("open", { url: LOCAL });
  await agent.use("open", { url: "back" });
  await until("the document again", async () => count() > before);
  await refused("click", { x: 50, y: 230 });
  await refused("screenshot");
  // The user lets it go on to another one, which still belongs to the shop.
  await stage.app.evaluate(({ webContents }, url) => {
    const page = webContents.getAllWebContents().find((contents) => contents.getURL() === url);
    const frame = page?.mainFrame.frames[0];
    return frame?.executeJavaScript("document.querySelectorAll('button')[1].click()", true);
  }, `${LOCAL}with-${kind}`);
  await until("the next document", async () => count() > before + 1);
  await refused("click", { x: 50, y: 230 });
  await refused("screenshot");
  expect(requests).not.toContain(`shop.test/clicked/${kind}`);
});

it("asks about a page of another site also when it has left its address", async () => {
  await agent.use("open", { url: `${LOCAL}out` });
  await agent.start("click", { ref: refOf(await agent.use("read"), "Sign out") });
  await until("the empty page", async () => (await stage.call("browserState", tab.id))?.url === "about:blank");
  // The action itself may have ended before the page was there. Otherwise there is a question, sooner or later.
  const asked = async () => (await stage.call("browserAgents")).requests.length > 0;
  const answered = () =>
    agent.answer(1).then(
      () => true,
      () => false,
    );
  await until("a question or the answer", async () => (await asked()) || (await answered()));
  if (await asked()) await button("Deny").click();
  await agent.answer();
  await refused("evaluate", { code: "origin + document.cookie" });
  await stage.call("browserNavigate", tab.id, `${LOCAL}blob`);
  await until("the document", async () => (await stage.call("browserState", tab.id))?.url.startsWith("blob:"));
  expect(await agent.use("evaluate", { code: "origin" })).toContain(LOCAL.slice(0, -1));
  await stage.call("browserNavigate", tab.id, `http://shop.test:${port}/blob`);
  await until("the document", async () =>
    (await stage.call("browserState", tab.id))?.url.startsWith("blob:http://shop"),
  );
  await refused("evaluate", { code: "origin" });
});

it("tells nothing private of a frame that is not allowed", async () => {
  await agent.use("open", { url: `${LOCAL}nested` });
  await stage.page.waitForTimeout(500);
  const seen = [await agent.use("read"), await agent.use("requests"), await agent.use("console")].join("\n");
  expect(seen).toContain(`Open their addresses to read it: http://shop.test:${port}`);
  expect(seen).toContain(`200 GET ${LOCAL}nested (mainFrame)`);
  // The first address of the frame is written in the page itself, and a warning of Electron repeats it.
  expect(seen.match(/.*(token|secret).*/g)).toBeNull();
});

it("does not type twice when the focus goes to another site", async () => {
  await agent.use("open", { url: `${LOCAL}pay` });
  const ref = refOf(await agent.use("read"), "Name");
  expect(await agent.use("type", { ref, text: "ab", submit: true })).toContain("Enter is not pressed");
  expect(await agent.use("evaluate", { code: "document.querySelector('input').value" })).toMatch(/^ab$/m);
});

it("frees a page that hangs, also while the agent goes on", async () => {
  await agent.use("open", { url: `${LOCAL}hang` });
  // It hangs after the answer, when nobody holds the page any more.
  await agent.use("click", { ref: refOf(await agent.use("read"), "Later") });
  await stage.page.waitForTimeout(2500);
  expect(await agent.use("open", { url: LOCAL }, 15_000)).toContain("Title: Shop");
  await agent.use("open", { url: `${LOCAL}hang` });
  const outline = await agent.use("read");
  const soon = [
    ["click", { ref: refOf(outline, "Soon") }],
    ["open", { url: LOCAL }],
  ];
  expect(await agent.use("several", soon, 25_000)).toContain("Title: Shop");
  // The user does not wait for the end of an action that cannot end.
  await agent.use("open", { url: `${LOCAL}hang` });
  const ref = refOf(await agent.use("read"), "Soon");
  await agent.start("several", [
    ["click", { ref }],
    ["resize", { width: 500, height: 400 }],
  ]);
  // Before it changes the size, the app waits three seconds for signs of life.
  await stage.page.waitForTimeout(7000);
  await stage.call("browserTake", tab.id);
  expect(await agent.answer()).toContain("The user has taken control");
  await go("", "Shop");
  // This click itself never ends: the app gives it up after a minute and a half.
  await agent.use("open", { url: `${LOCAL}hang` });
  const now = refOf(await agent.use("read"), "Now");
  const began = Date.now();
  const answer = await agent.use(
    "several",
    [
      ["click", { ref: now }],
      ["read", {}],
    ],
    110_000,
  );
  expect(answer).toMatch(/has not answered in time[\s\S]*Later/);
  expect(Date.now() - began).toBeLessThan(100_000);
}, 180_000);

it("lets the user leave a page that hangs, also right after the answer of an agent", async () => {
  /** Without an agent, as a mistake in the page of the user does it. */
  const hang = async () => {
    await go("hang", "Hang");
    await loaded();
    await inPage("void setTimeout(() => { for (;;); }, 50)");
    await stage.page.waitForTimeout(500);
  };
  const title = (wanted: string) =>
    until(wanted, async () => (await stage.call("browserState", tab.id))?.title === wanted, 15_000);
  const asked = (path = "hang") => requests.filter((request) => request === `localhost/${path}`).length;
  await go("", "Shop");
  await hang();
  await stage.call("browserNavigate", tab.id, LOCAL);
  await title("Shop");
  await hang();
  const again = async (reload: () => Promise<unknown>) => {
    const before = asked();
    await reload();
    await until("the page again", async () => asked() > before, 15_000);
    await loaded();
    assert.equal(await inPage("document.title"), "Hang");
    await hang();
  };
  await again(() => stage.call("browserAction", tab.id, "reload"));
  await again(() =>
    stage.app.evaluate(({ webContents }, url) => {
      const page = webContents.getAllWebContents().find((contents) => contents.getURL() === url);
      page?.sendInputEvent({ type: "keyDown", keyCode: "F5" });
      page?.sendInputEvent({ type: "keyUp", keyCode: "F5" });
    }, `${LOCAL}hang`),
  );
  await stage.call("browserAction", tab.id, "back");
  await title("Shop");
  // Neither a file nor a server that is not there is asked for twice. Nothing may be saved by the test.
  await hang();
  await stage.app.evaluate(({ webContents }, url) => {
    const page = webContents.getAllWebContents().find((contents) => contents.getURL() === url);
    page?.session.on("will-download", (event) => event.preventDefault());
    page?.once("render-process-gone", () => {
      (globalThis as unknown as { ended?: boolean }).ended = true;
    });
  }, `${LOCAL}hang`);
  for (const path of ["file", "nothing", "elsewhere"]) {
    await stage.call("browserNavigate", tab.id, LOCAL + path);
    await stage.page.waitForTimeout(4000);
    assert.equal(asked(path), 1, path);
  }
  await stage.call("browserNavigate", tab.id, "http://localhost:1/");
  const failed = async () => (await stage.call("browserState", tab.id))?.error?.includes("ERR_") === true;
  await until("the reason", failed, 15_000);
  await stage.page.waitForTimeout(3500);
  assert(await failed());
  assert.equal(await stage.app.evaluate(() => (globalThis as unknown as { ended?: boolean }).ended), undefined);
  await go("", "Shop");
  // Who presses again and again does not wait longer.
  for (const press of [
    () => stage.call("browserAction", tab.id, "reload"),
    () => stage.call("browserNavigate", tab.id, `${LOCAL}hang`),
  ]) {
    await hang();
    const before = asked();
    for (let count = 0; count < 5; count++) {
      await press();
      await stage.page.waitForTimeout(1000);
    }
    await until("the page again", async () => asked() > before, 3000);
    await loaded();
  }
  // A file that comes later than the end of the page leaves nothing in its place, and the tab says so.
  await hang();
  await stage.call("browserNavigate", tab.id, `${LOCAL}late-file`);
  const reason = async () => (await stage.call("browserState", tab.id))?.error?.includes("The page has closed");
  await until("the second request", async () => asked("late-file") === 2, 15_000);
  await loaded();
  assert(await reason());
  await go("", "Shop");
  // Of an agent whose answer has just ended.
  await agent.use("open", { url: `${LOCAL}hang` });
  await agent.use("click", { ref: refOf(await agent.use("read"), "Soon") });
  await agent.rests();
  await stage.call("browserNavigate", tab.id, LOCAL);
  await title("Shop");
  await loaded();
  assert.equal((await stage.call("browserState", tab.id))?.error, undefined);
  // A page that answers stays while the next one takes its time.
  await inPage("window.kept = 1");
  await stage.call("browserNavigate", tab.id, `${LOCAL}never`);
  await stage.page.waitForTimeout(5000);
  assert.equal(await inPage("kept"), 1);
  await go("", "Shop");
  await loaded();
}, 90_000);

it("asks the user before a page with unsaved input is left, and the agent only hears about it", async () => {
  await go("leave", "Leave");
  await show(tab);
  await until("the page in the window", async () => (await stage.call("browserState", tab.id))?.loading === false);
  const touch = () =>
    stage.app.evaluate(({ webContents }, url) => {
      const page = webContents.getAllWebContents().find((contents) => contents.getURL() === url);
      const at = { x: 50, y: 30, button: "left" as const, clickCount: 1 };
      page?.sendInputEvent({ type: "mouseDown", ...at });
      page?.sendInputEvent({ type: "mouseUp", ...at });
    }, `${LOCAL}leave`);
  await stage.page.waitForTimeout(500);
  await touch();
  await stage.page.waitForTimeout(300);
  await answerLeaving(1);
  await stage.call("browserNavigate", tab.id, LOCAL);
  await until("the question", async () => (await boxes()).includes("Leave this page?"));
  await stage.page.waitForTimeout(500);
  const state = await stage.call("browserState", tab.id);
  assert.deepEqual([state?.title, state?.loading, state?.error], ["Leave", false, undefined]);
  await answerLeaving(0);
  await stage.call("browserAction", tab.id, "reload");
  await until("the question", async () => (await boxes()).includes("Leave this page?"));
  await until("the page anew", async () => requests.filter((one) => one === "localhost/leave").length === 2);
  await loaded();
  await touch();
  await stage.page.waitForTimeout(300);
  expect(await agent.use("open", { url: LOCAL })).toMatch(/unsaved input would be lost[\s\S]*Title: Shop/);
  assert.deepEqual(await boxes(), []);
});

it("tells the agent about a crashed page at once and brings it back when asked to", async () => {
  await agent.use("open", { url: LOCAL });
  await stage.app.evaluate(({ webContents }, url) => {
    webContents
      .getAllWebContents()
      .find((contents) => contents.getURL() === url)
      ?.forcefullyCrashRenderer();
  }, LOCAL);
  await until("the crash", async () => (await stage.call("browserState", tab.id))?.error?.includes("closed"));
  expect(await agent.use("read")).toContain("The page has crashed. Open it again.");
  expect(await agent.use("open", { url: LOCAL })).toContain("Title: Shop");
  expect(await agent.use("read")).toContain("Buy");
});

it("goes on after a page that crashes during an action, for the agent and for the user", async () => {
  const crash = async () => {
    await agent.start("evaluate", { code: "await new Promise(() => undefined)" });
    await stage.page.waitForTimeout(1500);
    await stage.app.evaluate(({ webContents }, url) => {
      const page = webContents.getAllWebContents().find((contents) => contents.getURL() === url);
      page?.forcefullyCrashRenderer();
    }, LOCAL);
    expect(await agent.answer()).toContain("The page has crashed");
  };
  await crash();
  expect(await agent.use("read")).toContain("The page has crashed");
  expect(await agent.use("open", { url: LOCAL })).toContain("Title: Shop");
  await crash();
  await go("pay", "Pay");
  await go("", "Shop");
  await crash();
  await stage.call("browserAction", tab.id, "reload");
  await until("the page anew", async () => {
    const state = await stage.call("browserState", tab.id);
    return state?.loading === false && state.error === undefined;
  });
  expect(await agent.use("read")).toContain("Buy");
});

it("opens a page again that Chromium has lost on the way from the server", async () => {
  const PAY = `http://127.0.0.1:${port}/pay`;
  const asked = () => requests.filter((one) => one === "127.0.0.1/pay").length;
  await agent.use("open", { url: LOCAL });
  // Another site gets a process of its own. That one ends when the server has answered, but nothing is shown yet.
  await stage.app.evaluate(({ app, webContents }, url) => {
    const page = webContents.getAllWebContents().find((contents) => contents.getURL() === url);
    // Chromium also keeps a process in reserve, and which of them it takes nobody knows.
    const ended: number[] = [];
    const endOthers = () => {
      const shown = [...ended, ...webContents.getAllWebContents().map((contents) => contents.getOSProcessId())];
      const next = app.getAppMetrics().filter(({ type, pid }) => type === "Tab" && !shown.includes(pid));
      ended.push(...next.map(({ pid }) => pid));
      for (const { pid } of next) process.kill(pid);
    };
    let last = "";
    page?.session.webRequest.onHeadersReceived(({ resourceType, url: next }, go) => {
      go({});
      if (resourceType !== "mainFrame") return;
      // Only at the first of several tries.
      const again = next === last;
      last = next;
      if (again || next === url) return;
      const timer = setInterval(() => {
        if (page.getURL() === url) endOthers();
      }, 1);
      page.once("did-stop-loading", () => clearInterval(timer));
    });
  }, LOCAL);
  let lost = 0;
  for (let round = 0; round < 12 && lost < 2; round++) {
    const before = asked();
    const answer = await agent.use("open", { url: PAY });
    // It may also have ended a moment too late, when the page was there.
    if (!answer.includes("The page has crashed")) expect(answer).toContain("Title: Pay");
    if (asked() > before + 1) lost++;
    await agent.use("open", { url: LOCAL });
  }
  expect(lost).toBe(2);
});

it("opens the next page also while the one before is still crashing", async () => {
  for (let round = 0; round < 8; round++) {
    await agent.use("open", { url: LOCAL });
    await stage.app.evaluate(({ webContents }, url) => {
      const page = webContents.getAllWebContents().find((contents) => contents.getURL() === url);
      page?.forcefullyCrashRenderer();
    }, LOCAL);
    await stage.call("browserNavigate", tab.id, `${LOCAL}pay`);
    await until("the next page", async () => {
      const state = await stage.call("browserState", tab.id);
      return state?.title === "Pay" && !state.loading && state.error === undefined;
    });
  }
});

it("says that an address does not answer, and nothing about the page before", async () => {
  await agent.use("open", { url: LOCAL });
  const answer = await agent.use("open", { url: `${LOCAL}never` }, 30_000);
  expect(answer).toContain("never has not answered in 20 seconds");
  expect(answer).not.toContain("Shop");
  await agent.use("open", { url: LOCAL });
});

it("has met no error of its own", async () => {
  assert.deepEqual(await pair.failures(), []);
});
