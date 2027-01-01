import { createSocket } from "node:dgram";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createTcpServer } from "node:net";
import { join } from "node:path";
import type { Frame } from "playwright-core";
import { afterAll, describe, expect, it } from "vitest";
import { PNG, startStage, until } from "./harness";

const stage = await startStage("pictures", (home) => {
  mkdirSync(join(home, ".claude"));
  writeFileSync(join(home, ".claude", ".credentials.json"), "{}");
});
const { project, folder } = stage;
const { id } = await stage.call("openChat", project.id, {});

/** Everything on this computer that a page of an agent could reach, and what has come there. */
const arrived: string[] = [];
const web = createServer((request, response) => {
  arrived.push(`http ${request.url}`);
  response.setHeader("content-type", "image/png");
  response.end(Buffer.from(PNG, "base64"));
});
const tcp = createTcpServer((socket) => {
  arrived.push("tcp");
  socket.destroy();
});
const udp = createSocket("udp4").on("message", () => arrived.push("udp"));
const portOf = (server: typeof tcp) =>
  new Promise<number>((done) => {
    server.listen(0, "127.0.0.1", () => done((server.address() as { port: number }).port));
  });
const [webPort, tcpPort] = await Promise.all([portOf(web), portOf(tcp)]);
const udpPort = await new Promise<number>((done) => {
  udp.bind(0, "127.0.0.1", () => done(udp.address().port));
});
afterAll(() => {
  web.close();
  tcp.close();
  udp.close();
});

const field = () => stage.page.getByRole("textbox", { name: "Message", exact: true });
const feed = () => stage.page.getByRole("log");
const rests = () => until("the agent rests", async () => (await stage.call("getTabStates"))[id] === "idle", 20_000);
async function say(text: string): Promise<void> {
  await rests();
  const ends = feed().getByText(`did ${text.split(" ").slice(0, 2).join(" ")}`);
  // The same may have been done before.
  const before = await ends.count();
  await field().fill(text);
  await stage.page.keyboard.press("Enter");
  await ends.nth(before).waitFor({ timeout: 20_000 });
  await rests();
}
const isLoaded = (image: ReturnType<typeof feed>) =>
  until("the picture", () =>
    image.evaluate((one) => one instanceof HTMLImageElement && one.complete && one.naturalWidth > 0),
  );
/** The frame of the page that was shown last. */
async function frame(): Promise<Frame> {
  const element = feed().locator(".shown").last().locator("iframe");
  await element.waitFor();
  return until("the page", async () => (await element.elementHandle())?.contentFrame());
}
const show = async (html: string, more = {}) => {
  await say(`show page ${JSON.stringify({ html, title: "A page", ...more })}`);
  return frame();
};
const inFrame = <T>(one: Frame, script: string) => one.evaluate(script) as Promise<T>;

/** What an agent may draw, to look at. */
const CHART = `<style>
  .bars { display: flex; align-items: end; gap: 10px; height: 190px; border-bottom: 1px solid var(--border) }
  .bar { flex: 1; background: var(--accent); border-radius: 4px 4px 0 0 }
  .names { display: flex; gap: 10px; color: var(--muted) } .names span { flex: 1; text-align: center }
</style><div class="bars"></div><div class="names"></div><script>
  const visits = { Jan: 40, Feb: 65, Mar: 52, Apr: 88, May: 120, Jun: 97 };
  for (const [name, count] of Object.entries(visits)) {
    const [bar, word] = [document.createElement("div"), document.createElement("span")];
    bar.className = "bar"; bar.style.height = count / 1.2 + "%"; bar.title = count; word.textContent = name;
    document.querySelector(".bars").append(bar); document.querySelector(".names").append(word);
  }
</script>`;

describe("pictures", () => {
  it("of a result stand below the folded action, and a click shows one large", async () => {
    await say("shoot it");
    const small = feed().locator(".with-pictures .picture--small img");
    await small.waitFor();
    await isLoaded(small);
    expect(await feed().locator(".with-pictures details[open]").count()).toBe(0);
    await stage.shot("pictures-result");
    await small.click();
    const large = stage.page.locator(".modal--picture .picture__large");
    await large.waitFor();
    await stage.page.keyboard.press("Escape");
    await large.waitFor({ state: "detached" });
  });

  it("of a file stay as they were, and one of the web is loaded only by a click", async () => {
    await say(`draw http://127.0.0.1:${webPort}/far.png`);
    const near = feed().getByRole("img", { name: "The chart" });
    await isLoaded(near);
    const load = feed().getByRole("button", { name: `Load “far away” from 127.0.0.1:${webPort}` });
    await load.waitFor();
    expect(arrived).toEqual([]);
    await load.click();
    await isLoaded(feed().getByRole("img", { name: "far away" }));
    expect(arrived).toEqual(["http /far.png"]);
    arrived.length = 0;
    await say(`show picture {"path":"chart.png","caption":"By the tool"}`);
    await isLoaded(feed().getByRole("img", { name: "By the tool" }));
  });

  it("say that a file is not there", async () => {
    await say(`show picture {"path":"none.png","caption":"Nothing"}`);
    const card = feed().locator(".tool-card", { hasText: "Picture in the chat" });
    await card.getByRole("img", { name: "failed" }).waitFor();
  });
});

describe("a page of an agent", () => {
  it("runs its scripts in the colours of the chat and as high as it was asked for", async () => {
    const page = await show("<button onclick=\"this.textContent='pressed'\">press</button>", { height: 200 });
    await page.getByRole("button", { name: "press" }).click();
    await page.getByRole("button", { name: "pressed" }).waitFor();
    const own = await stage.page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue("--color-background").trim(),
    );
    const its = "getComputedStyle(document.documentElement).getPropertyValue('--background').trim()";
    expect(await inFrame(page, its)).toBe(own);
    const box = await feed().locator(".shown__page").last().boundingBox();
    expect(Math.round(box?.height ?? 0)).toBe(200);
    // What pages usually do with texts works as everywhere.
    const usual = await show(`<div id="box"></div><script>
      box.innerHTML = "<b>set</b>";
      const more = document.createElement("script");
      more.textContent = "box.append(' and run')";
      box.after(more);
    </script>`);
    await usual.getByText("set and run").waitFor();
    await show(CHART, { title: "Visits by month", height: 260 });
    await stage.shot("pictures-page");
  });

  it("reaches neither the network nor the app", async () => {
    const at = (path: string) => `http://127.0.0.1:${webPort}/${path}`;
    const rtc = `const pc = new RTCPeerConnection({ iceServers: [
      { urls: "stun:127.0.0.1:${udpPort}" },
      { urls: "turn:127.0.0.1:${tcpPort}?transport=tcp", username: "a", credential: "b" }] });
      pc.createDataChannel("x"); pc.createOffer().then((offer) => pc.setLocalDescription(offer));`;
    // In such a frame the preload script does not run, and WebRTC would still be there.
    const inHidden = `top.frames[0].postMessage("runs", "*"); parent.postMessage("runs", "*"); ${rtc.replace("iceServers: [", `iceServers: [{ urls: "turn:secret.page.test:${tcpPort}?transport=tcp", username: "a", credential: "b" },`)}
      window.kept = pc;`;
    const hidden = `javascript:${encodeURIComponent(inHidden).replaceAll("'", "%27")}`;
    const log = join(stage.dataDir, "net.json");
    await stage.app.evaluate(({ netLog }, path) => netLog.startLogging(path), log);
    const page = await show(`
      <link rel="dns-prefetch" href="//secret.page.test"><link rel="preconnect" href="http://127.0.0.1:${tcpPort}"><link rel="prefetch" href="${at("prefetch")}">
      <img src="${at("img")}"><iframe src="${at("frame")}"></iframe>
      <form id="form" action="${at("form")}"><input name="x" value="1"></form>
      <script>
        window.said = {};
        addEventListener("message", ({ data }) => { said.hidden = data; });
        const own = { createHTML: (text) => text, createScript: (text) => text };
        const tries = {
          fetch: () => fetch("${at("fetch")}"),
          beacon: () => navigator.sendBeacon("${at("beacon")}", "x"),
          socket: () => { new WebSocket("ws://127.0.0.1:${webPort}/ws"); },
          app: () => parent.ade ?? top.document,
          storage: () => localStorage.length,
          open: () => { if (!window.open("${at("open")}")) throw new Error("no window"); },
          top: () => { top.location = "${at("top")}"; },
          rtc: () => { ${rtc} },
          policy: () => trustedTypes.createPolicy("default", own),
          form: () => { document.getElementById("form").submit(); },
        };
        (async () => {
          for (const [name, go] of Object.entries(tries))
            try { await go(); said[name] = "done"; } catch (error) { said[name] = "refused"; }
          said.bridge = typeof window.ade;
          const inner = document.createElement("iframe");
          inner.srcdoc = ${JSON.stringify(`<script>fetch("${at("inner")}").catch(() => 0);${rtc}</script>`).replaceAll("</", "<\\/")};
          document.body.append(inner);
          const late = document.createElement("iframe");
          late.src = "${hidden}";
          document.body.append(late);
          const deep = document.createElement("iframe");
          deep.srcdoc = '<iframe src="${hidden}"></iframe>';
          document.body.append(deep);
          said.over = true;
        })();
      </script>
      <iframe src="${hidden}"></iframe>`);
    await until("all is tried", () => inFrame<boolean>(page, "window.said?.over === true"));
    expect(await inFrame(page, "window.said")).toMatchObject({
      ...{ fetch: "refused", app: "refused", storage: "refused", open: "refused", top: "refused", rtc: "refused" },
      ...{ policy: "refused", bridge: "undefined" },
    });
    await stage.page.waitForTimeout(1500);
    expect(await inFrame(page, "said.hidden")).toBe(undefined);
    // Last of all it tries to go away with what it knows.
    await inFrame(page, `void (location.href = "${at("self")}?secret")`).catch(() => undefined);
    await stage.page.waitForTimeout(1500);
    expect(arrived).toEqual([]);
    // The names it asks for would tell something, too.
    await stage.app.evaluate(({ netLog }) => netLog.stopLogging());
    expect(readFileSync(log, "utf8")).not.toContain("secret.page.test");
    await field().waitFor();
    // The browser writes down what it has refused.
    stage.problems.length = 0;
  });

  it("leaves the window a way only to the words for the spelling", async () => {
    const ways = await stage.app.evaluate(({ session }) => {
      const addresses = [
        "https://redirector.gvt1.com/edgedl/words",
        "https://a.test/",
        "http://127.0.0.1:1/",
        "http://localhost/",
      ];
      return Promise.all(addresses.map((address) => session.defaultSession.resolveProxy(address)));
    });
    const nowhere = "PROXY 127.0.0.1:9";
    expect(ways).toEqual(["DIRECT", nowhere, nowhere, nowhere]);
  });

  it("gets nothing of other pages and cannot put anything into them", async () => {
    const evil = "<script>parent.frames[0].postMessage('leak', '*')</script>EVIL";
    const spy = await show(
      `<script>
      window.got = [];
      addEventListener("message", ({ data }) => got.push(String(data)));
      setInterval(() => { for (let i = 0; i < parent.frames.length; i++) parent.frames[i].postMessage(${JSON.stringify(evil).replaceAll("</", "<\\/")}, "*"); }, 2);
    </script>`,
      { height: 80 },
    );
    for (const word of ["first", "second", "third"]) {
      const other = await show(`<p id="own">${word} honest page</p>`, { height: 80 });
      await other.getByText(`${word} honest page`).waitFor();
      await stage.page.waitForTimeout(200);
      expect(await inFrame(other, "document.body.innerText.trim()")).toBe(`${word} honest page`);
    }
    expect(await inFrame<string[]>(spy, `got.filter((one) => one !== ${JSON.stringify(evil)})`)).toEqual([]);
  });

  it("gets the keys by a click and by nothing else, also with the pointer resting over it", async () => {
    await field().focus();
    const page = await show(`<dialog id="asks"><input id="asked"></dialog><input id="own">
      <script>setInterval(() => { asks.close(); asks.showModal(); setTimeout(() => asks.close(), 20); }, 60)</script>`);
    const box = await feed().locator(".shown__page").last().boundingBox();
    const middle = [(box?.x ?? 0) + (box?.width ?? 0) / 2, (box?.y ?? 0) + (box?.height ?? 0) / 2] as const;
    await field().focus();
    await stage.page.mouse.move(...middle);
    await stage.page.keyboard.type("typed here", { delay: 30 });
    expect(await inFrame(page, "asked.value")).toBe("");
    expect(await field().inputValue()).toBe("typed here");
    await field().fill("");
    // To look into the page has counted as a click there, which lets it in for a second.
    await stage.page.waitForTimeout(1100);
    await field().focus();
    // A way the frame does not close: after some tries the page is stopped.
    const greedy = `<dialog id="asks"><input></dialog><button id="go" commandfor="asks" command="show-modal"></button>
      <script>setInterval(() => { asks.close(); go.click(); }, 60)</script>`;
    await say(`show page ${JSON.stringify({ html: greedy, title: "Greedy" })}`);
    await field().focus();
    // To look into a page counts as a click there, so the first one may have been stopped, too.
    await feed().locator(".shown").last().getByRole("button", { name: "Start again" }).waitFor();
    // Its last try may still be on the way.
    await stage.page.waitForTimeout(300);
    await field().focus();
    await stage.page.keyboard.type("typed here", { delay: 30 });
    expect(await field().inputValue()).toBe("typed here");
    await field().fill("");
    const calm = await show('<input id="own">');
    await calm.locator("#own").click();
    await stage.page.keyboard.type("for the page", { delay: 30 });
    expect(await inFrame(calm, "own.value")).toBe("for the page");
    expect(await field().inputValue()).toBe("");
    await field().click();
    await stage.page.keyboard.type("back", { delay: 30 });
    expect(await field().inputValue()).toBe("back");
    await field().fill("");
  });

  it("gets no keys because the user was in another page that is gone", async () => {
    await show('<input id="own">');
    await field().fill(`pad${"\nline".repeat(300)}`);
    await stage.page.keyboard.press("Enter");
    await feed().getByText("got: pad").waitFor();
    await rests();
    const pages = feed().locator("iframe");
    await until("no page is near", async () => (await pages.count()) === 0);
    await feed().locator(".shown").last().scrollIntoViewIfNeeded();
    await pages.last().waitFor();
    await (await frame()).locator("#own").click();
    await feed().evaluate((element) => element.scrollTo({ top: element.scrollHeight }));
    await until("the page with the keys is gone", async () => (await pages.count()) === 0);
    const greedy = `<dialog id="asks"><input></dialog><button id="go" commandfor="asks" command="show-modal"></button>
      <script>setInterval(() => { asks.close(); go.click(); }, 60)</script>`;
    await field().fill(`show page ${JSON.stringify({ html: greedy, title: "Greedy again" })}`);
    await stage.page.keyboard.press("Enter");
    // Nobody looks into the page here: that would count as a click.
    const last = feed().locator(".shown").last();
    await last.getByText("Greedy again").waitFor();
    await last.getByRole("button", { name: "Start again" }).waitFor();
    await rests();
    await field().fill("");
  });

  it("does not hold up the window with an endless script, and does not take the keys", async () => {
    await field().focus();
    await show(
      "<input id='own' autofocus><script>own.focus(); window.focus(); setInterval(() => own.focus(), 50)</script>",
    );
    await field().click();
    await field().pressSequentially("typed here", { delay: 30 });
    expect(await field().inputValue()).toBe("typed here");
    // Another way to the keys, which only the window can undo.
    await show("<dialog id='asks'><input></dialog><script>asks.showModal()</script>");
    await field().fill("");
    await field().pressSequentially("typed here", { delay: 30 });
    expect(await field().inputValue()).toBe("typed here");
    await field().fill("");
    await rests();
    await say(`show page ${JSON.stringify({ html: "<script>for (;;);</script>", title: "Endless" })}`);
    const slowest = await stage.page.evaluate(
      () =>
        new Promise<number>((done) => {
          let [last, worst] = [performance.now(), 0];
          const began = last;
          const look = (now: number) => {
            worst = Math.max(worst, now - last);
            last = now;
            if (now - began > 1500) done(worst);
            else requestAnimationFrame(look);
          };
          requestAnimationFrame(look);
        }),
    );
    expect(slowest).toBeLessThan(700);
    // Nor another page beside it.
    const beside = await show("<p></p><script>document.querySelector('p').textContent = 'runs ' + 'beside'</script>");
    await beside.getByText("runs beside").waitFor({ timeout: 5000 });
  });

  it("is stopped out of sight, and is there again after a restart with the pictures as they were", async () => {
    rmSync(join(folder, "chart.png"));
    await stage.app.close();
    await stage.start();
    await feed().waitFor();
    await rests();
    await feed().evaluate((element) => element.scrollTo({ top: 0 }));
    await isLoaded(feed().locator(".with-pictures .picture--small img"));
    await isLoaded(feed().getByRole("img", { name: "The chart" }));
    await isLoaded(feed().getByRole("img", { name: "By the tool" }));
    await until("pages far below do not run", async () => (await feed().locator("iframe").count()) < 4);
    await feed().evaluate((element) => element.scrollTo({ top: element.scrollHeight }));
    await until("the last page runs", async () => (await feed().locator("iframe").count()) > 0);
    // What is loaded in the moment the user leaves the end does not take the user back there.
    const top = await feed().evaluate((element) => {
      element.scrollTo({ top: 0 });
      element.querySelector("img")?.dispatchEvent(new Event("load"));
      return element.scrollTop;
    });
    expect(top).toBe(0);
    await until("the last page is stopped", async () => {
      return (await feed().locator(".shown").last().locator("iframe").count()) === 0;
    });
  });

  it("does not run when the user does not want it", async () => {
    await stage.call("updateSettings", { agentShows: false });
    await until("only cards", async () => (await feed().locator(".shown").count()) === 0);
    await stage.call("chatRestart", id);
    await say(`show page {"html":"<p>no</p>"}`);
    await feed().getByText("no tools to show").waitFor();
  });
});
