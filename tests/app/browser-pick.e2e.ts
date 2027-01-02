import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { Pair, serve, shop, signedIn } from "./browsing";
import { startStage, until } from "./harness";

const INNER = `<title>Inner</title><body style="margin:0">
<a class="deep" href="#" style="display:block;width:80px;height:30px">Deep</a>`;

/** All places are given, so that a point of the page is known to the test. */
const page = (strange: string) => `<title>Shop</title><style>body { margin: 0; height: 3000px }
  .at { position: absolute; margin: 0; border: 0; box-sizing: border-box }
  .mark::before { content: "x"; display: block; width: 60px; height: 20px }</style>
<div class="cards">
  <div><button class="buy big at" style="left:20px;top:20px;width:120px;height:36px">Add to <b>cart</b></button></div>
  <div><button class="buy at" style="left:160px;top:20px;width:120px;height:36px">Add to cart</button></div>
</div>
<input class="at" type="password" value="hidden-word" aria-label="Password" style="left:20px;top:80px;width:150px;height:30px">
<textarea class="at" style="left:200px;top:80px;width:150px;height:30px">typed-words</textarea>
<iframe src="/inner" class="at" style="left:20px;top:130px;width:200px;height:60px"></iframe>
<iframe src="${strange}" class="at other" style="left:240px;top:130px;width:100px;height:60px"></iframe>
<div id="host" class="at" style="left:20px;top:210px;width:100px;height:30px"></div>
<a class="mark at" style="left:140px;top:210px;width:60px;height:20px"></a>
<svg class="at sign" style="left:220px;top:210px" width="40" height="40"><path d="M0 0h40v40H0z"/></svg>
<div class="list at" style="left:20px;top:270px;width:200px;height:40px;overflow:auto"><p style="height:400px;margin:0">Long</p></div>
<button id="holder" class="at" style="left:20px;top:330px;width:240px;height:40px;text-align:left">Go <input value="typed-one" style="width:90px"> now</button>
<label class="at" style="left:280px;top:330px;width:240px;height:40px"><input id="tick" type="checkbox" style="position:absolute;left:0;top:10px;width:20px;height:20px;margin:0">
  <span style="margin-left:30px">Remind after <input value="typed-two" style="width:60px"> days</span></label>
<div contenteditable class="at" style="left:20px;top:390px;width:200px;height:40px">typed-three</div>
<section class="at" style="left:280px;top:390px;width:240px;height:60px;padding-top:30px">Note: <div contenteditable>typed-four <b>typed-five</b></div></section>
<p id="names">Save <input value="typed-six" style="width:50px"> as</p>
<button class="at named" aria-labelledby="names" style="left:20px;top:460px;width:120px;height:40px">x</button>
<div role="textbox" class="at" style="left:280px;top:460px;width:200px;height:40px">typed-seven</div>
<input type="submit" value="Send it" class="at" style="left:160px;top:460px;width:100px;height:40px">
<h2 class="at far" style="left:20px;top:900px;width:200px;height:40px">Far away</h2>
<script>
  host.attachShadow({ mode: "closed" }).innerHTML = '<span class="inside" style="display:block;height:30px">Shadow</span>';
  window.seen = 0;
  for (const type of ["mousemove", "pointerdown", "click", "wheel", "keydown"]) addEventListener(type, () => seen++, true);
</script>`;

const other = await serve((_request, response) => response.writeHead(200, { "content-type": "text/html" }).end(INNER));
const { local, close } = await shop((port) => ({
  "/shop": page(`http://other.test:${other.port}/`),
  "/inner": INNER,
  "/next": `<title>Next</title><p>${port}`,
}));
const stage = await startStage("browser-pick", signedIn);
const pair = new Pair(stage, local);
const { button, go, show, inPage, agent } = pair;

const picture = stage.page.locator(".picking__picture");
const frame = stage.page.locator(".picking__name");
const note = stage.page.getByRole("textbox", { name: "What is to be done with it?" });
const choose = button("Choose an element for the chat");
const field = stage.page.locator(".composer__text");
const pictures = stage.page.locator(".composer .pictures__image");
const pins = stage.page.locator(".picking__pin");

let zoom = 1;
async function zoomTo(factor: number): Promise<void> {
  zoom = factor;
  await stage.app.evaluate(
    ({ webContents }, [server, wanted]) => {
      const page = webContents.getAllWebContents().find((contents) => contents.getURL().startsWith(server));
      page?.setZoomFactor(wanted);
    },
    [local, factor] as const,
  );
}

/** Where a point of the page is over the picture. */
const at = (x: number, y: number) => ({ position: { x: x * zoom, y: y * zoom } });

async function names(x: number, y: number, name: string): Promise<void> {
  await until(`the frame around ${name}`, async () => {
    await picture.hover(at(x, y));
    return (await frame.count()) === 1 && (await frame.textContent())?.startsWith(name);
  });
}

async function pick(x: number, y: number, wish: string): Promise<void> {
  await picture.click(at(x, y));
  await note.fill(wish);
  await note.press("Enter");
  await note.waitFor({ state: "detached" });
}

async function begin(): Promise<void> {
  await pair.loaded();
  await choose.click();
  await picture.waitFor();
}

/** The field of the chat, which is emptied for the next test. */
async function taken(): Promise<string> {
  await show(pair.chat);
  const text = await field.inputValue();
  await field.fill("");
  for (let left = await pictures.count(); left > 0; left--) await button("Remove picture").first().click();
  await show(pair.tab);
  return text;
}

beforeAll(async () => {
  await pair.open();
  // The chat has been seen, so what is chosen goes there.
  await show(pair.chat);
  await field.waitFor();
  await show(pair.tab);
  await go("shop", "Shop");
});
// Every test begins with an empty field and with the page, also after one that has failed.
beforeEach(async () => {
  await taken();
});
afterAll(() => {
  close();
  other.close();
});

it("puts several elements with notes, pictures and facts into the field of the chat", async () => {
  await begin();
  expect(await choose.getAttribute("aria-pressed")).toBe("true");
  await names(40, 30, "button.buy · 120×36");
  await pick(40, 30, "make it wider");
  await until("the first number", async () => (await pins.allTextContents()).join() === "1");
  await pick(200, 30, "");
  await until("both numbers", async () => (await pins.allTextContents()).join() === "1,2");
  expect(await stage.page.locator(".browser__picking").textContent()).toContain(": 2");
  await button("To the chat").click();
  const text = await field.inputValue();
  expect(text).toContain(`1. button.buy on ${local}shop: make it wider\n> selector: button.buy.big\n`);
  expect(text).toContain("> size 120×36, role button, text “Add to cart”");
  expect(text).toMatch(/2\. button\.buy on \S+shop\n> selector: .*nth-child\(2\) > button\.buy\.at\n/);
  expect(await pictures.count()).toBe(2);
  // Something low is shown with 24 dots around it, and here the page begins 20 dots before it.
  const size = await pictures.first().evaluate((one) => [(one as HTMLImageElement).naturalWidth, devicePixelRatio]);
  expect(size[0]).toBe(164 * size[1]);
  await show(pair.tab);
  expect(await picture.count()).toBe(0);
  expect(await inPage("seen")).toBe(0);
});

it("finds elements in frames, in closed shadows, behind drawn marks and in a zoomed page", async () => {
  await begin();
  await names(60, 145, "a.deep");
  await names(260, 150, "iframe.at");
  await names(40, 220, "span.inside");
  await names(150, 215, "a.mark");
  await names(230, 220, "svg.at");
  await pick(60, 145, "in the frame");
  await pick(40, 220, "in the shadow");
  await stage.page.keyboard.press("Escape");
  await picture.waitFor({ state: "detached" });
  const text = await taken();
  expect(text).toContain(`> in a frame with ${local}inner`);
  expect(text).toContain("> selector: #host >>> span.inside");
  for (const factor of [1.25, 2]) {
    await zoomTo(factor);
    await begin();
    await names(40, 30, "button.buy · 120×36");
    await choose.click();
    await picture.waitFor({ state: "detached" });
  }
  await zoomTo(1);
});

it("moves the page under the picture, with the numbers on it", async () => {
  await begin();
  await pick(40, 30, "first");
  await pins.waitFor();
  await picture.hover(at(300, 30));
  await stage.page.mouse.wheel(0, 600);
  await until("the page further down", async () => (await inPage("scrollY")) === 600);
  await until("the number out of sight", async () => (await pins.boundingBox())?.y !== undefined);
  await names(40, 310, "h2.at · 200×40");
  await pick(40, 310, "second");
  const text = await taken();
  expect(text).toContain("text “Far away”");
  expect(text).toContain("2. h2.at");
  await inPage("scrollTo(0, 0)");
  await begin();
  await picture.hover(at(60, 290));
  await stage.page.mouse.wheel(0, 100);
  await until("the list further down", async () => (await inPage("document.querySelector('.list').scrollTop")) === 100);
  expect(await inPage("scrollY")).toBe(0);
  await stage.page.keyboard.press("Escape");
  await picture.waitFor({ state: "detached" });
});

it("never tells what is typed into fields", async () => {
  await begin();
  await pick(40, 95, "the password");
  await pick(220, 95, "the text");
  await until("both", async () => (await pins.count()) === 2);
  const text = await taken();
  expect(text).toContain("text “Password”");
  expect(text).not.toMatch(/hidden-word|typed-words/);
});

it("nor what is typed inside of an element, into editable texts and into what names it", async () => {
  await begin();
  const places = [
    [24, 334],
    [290, 350],
    [40, 410],
    [290, 395],
    [40, 480],
    [300, 480],
    [180, 480],
  ];
  for (const [x, y] of places) await pick(x, y, "");
  await until("all of them", async () => (await pins.count()) === places.length);
  const text = await taken();
  expect(text).not.toContain("typed-");
  for (const words of ["Go now", "Remind after days", "Note:", "Save as", "Send it"])
    expect(text).toContain(`text “${words}”`);
});

it("ends with Escape, a note first, and when the page goes elsewhere", async () => {
  await begin();
  await picture.click(at(40, 30));
  await note.press("Escape");
  await note.waitFor({ state: "detached" });
  expect(await picture.count()).toBe(1);
  await stage.page.keyboard.press("Escape");
  await picture.waitFor({ state: "detached" });
  await begin();
  await stage.call("browserNavigate", pair.tab.id, `${local}next`);
  await picture.waitFor({ state: "detached" });
  await go("shop", "Shop");
});

it("is off while an agent uses the page, and gives the page to it", async () => {
  await begin();
  await agent.start("evaluate", { code: "await new Promise((done) => setTimeout(() => done('slow'), 1500))" });
  await picture.waitFor({ state: "detached" });
  expect(await choose.isDisabled()).toBe(true);
  expect(await agent.answer()).toContain("slow");
  await agent.rests();
  await begin();
  await names(40, 30, "button.buy");
  await choose.click();
  await picture.waitFor({ state: "detached" });
  // Nobody has left the protocol there.
  const attached = await stage.app.evaluate(
    ({ webContents }) => webContents.getAllWebContents().filter((contents) => contents.debugger.isAttached()).length,
  );
  expect(attached).toBe(0);
});

it("goes on while an agent waits for the permission to use the page", async () => {
  const site = `http://other.test:${other.port}/`;
  await stage.call("browserNavigate", pair.tab.id, site);
  await until("the other site", async () => (await stage.call("browserState", pair.tab.id))?.title === "Inner");
  await begin();
  await names(20, 10, "a.deep");
  await agent.start("read");
  await button("Deny").waitFor();
  // Nothing but the page itself is there.
  await until("no frame", async () => {
    await picture.hover(at(200, 200));
    return (await frame.count()) === 0;
  });
  await names(20, 10, "a.deep");
  await button("Deny").click();
  expect(await agent.answer()).toContain("has not allowed");
  await pick(20, 10, "still here");
  expect(await taken()).toContain("text “Deep”");
  await go("shop", "Shop");
});

it("offers a session where the project has no chat", async () => {
  await stage.call("closeTab", pair.chat.id);
  await choose.click();
  await button("Session with an agent…").click();
  await stage.page.getByRole("dialog").getByRole("button", { name: "Close" }).first().waitFor();
  await stage.page.keyboard.press("Escape");
  expect(await pair.failures()).toEqual([]);
});
