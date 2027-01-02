import type { Locator } from "playwright-core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { Pair, shop, signedIn } from "./browsing";
import { startStage, until } from "./harness";

const { local, close } = await shop(() => ({
  "/shop": `<title>Shop</title><body style="margin:0;background:#fff"><h1>Goods</h1>`,
}));
const stage = await startStage("marks", signedIn);
const pair = new Pair(stage, local);
const { button, show } = pair;
const { page } = stage;

const dialog = page.getByRole("dialog", { name: "Marks on the picture" });
const drawing = dialog.locator(".marks__picture > svg");
const inField = page.locator(".composer .pictures__image");
const tool = (name: string) => dialog.getByRole("button", { name, exact: true });
const count = () => drawing.getAttribute("aria-label");

async function drag(from: [number, number], to: [number, number]): Promise<void> {
  const box = await drawing.boundingBox();
  if (!box) throw new Error("There is no drawing.");
  await page.mouse.move(box.x + from[0], box.y + from[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + to[0], box.y + to[1], { steps: 4 });
  await page.mouse.up();
}

/** How many dots of a picture have nearly this colour, and its size. */
const dots = (picture: Locator, colour: [number, number, number]) =>
  picture.evaluate(async (element, [red, green, blue]) => {
    const image = element as HTMLImageElement;
    await image.decode();
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [image.naturalWidth, image.naturalHeight];
    const pen = canvas.getContext("2d") as CanvasRenderingContext2D;
    pen.drawImage(image, 0, 0);
    const { data } = pen.getImageData(0, 0, canvas.width, canvas.height);
    let found = 0;
    for (let at = 0; at < data.length; at += 4) {
      const away = Math.abs(data[at] - red) + Math.abs(data[at + 1] - green) + Math.abs(data[at + 2] - blue);
      if (away < 12) found++;
    }
    return { found, width: canvas.width };
  }, colour);
const RED: [number, number, number] = [232, 71, 63];
const BLUE: [number, number, number] = [47, 111, 237];

beforeAll(async () => {
  await pair.open();
  await show(pair.chat);
  await show(pair.tab);
  await pair.go("shop", "Shop");
});
afterAll(close);

it("takes a picture of the page into the field, and marks can be drawn on it", async () => {
  await button("Picture of the page into the chat").click();
  await page.getByText("The picture is in the field of").first().waitFor();
  await show(pair.chat);
  expect((await dots(inField, RED)).found).toBe(0);
  const { width } = await dots(inField, RED);
  await button("Mark the picture").click();
  await drag([40, 120], [240, 200]);
  await tool("Blue").click();
  await tool("Frame").click();
  await drag([260, 40], [380, 90]);
  await tool("Number").click();
  await drawing.click({ position: { x: 60, y: 60 } });
  await tool("Text").click();
  await drawing.click({ position: { x: 100, y: 260 } });
  await page.keyboard.type("not level");
  await page.keyboard.press("Enter");
  await until("all marks", async () => (await count()) === "Marks: 4");
  await tool("Done").dblclick();
  await dialog.waitFor({ state: "detached" });
  const marked = await dots(inField, RED);
  // An arrow of 215 dots, four dots wide, and its head.
  expect(marked.found).toBeGreaterThan(600);
  expect(marked.width).toBe(width);
  expect((await dots(inField, BLUE)).found).toBeGreaterThan(1200);
});

it("keeps the marks changeable until the message is sent, and gives the picture back without them", async () => {
  const before = await inField.getAttribute("src");
  await button("Mark the picture").click();
  await until("the marks", async () => (await count()) === "Marks: 4");
  await page.keyboard.press("Control+KeyZ");
  await until("one less", async () => (await count()) === "Marks: 3");
  await page.keyboard.press("Control+Shift+KeyZ");
  await until("all again", async () => (await count()) === "Marks: 4");
  for (let left = 3; left >= 0; left--) {
    await tool("Undo").click();
    await until("one less", async () => (await count()) === `Marks: ${left}`);
  }
  await tool("Done").click();
  await dialog.waitFor({ state: "detached" });
  expect(await inField.getAttribute("src")).not.toBe(before);
  expect((await dots(inField, RED)).found).toBe(0);
});

it("asks before marks are lost, and a field for words closes before the window", async () => {
  await button("Mark the picture").click();
  await drawing.waitFor();
  await tool("Text").click();
  await drawing.click({ position: { x: 100, y: 100 } });
  await page.keyboard.type("nothing");
  await page.keyboard.press("Escape");
  await dialog.getByPlaceholder("Text, then Enter").waitFor({ state: "detached" });
  expect(await count()).toBe("Marks: 0");
  await tool("Arrow").click();
  await drag([40, 40], [140, 90]);
  await until("the arrow", async () => (await count()) === "Marks: 1");
  await page.keyboard.press("Escape");
  const question = page.getByRole("dialog", { name: "Drop the marks?" });
  await question.getByRole("button", { name: "Cancel" }).click();
  expect(await count()).toBe("Marks: 1");
  await page.keyboard.press("Escape");
  await question.getByRole("button", { name: "Drop the marks" }).click();
  await dialog.waitFor({ state: "detached" });
  expect((await dots(inField, RED)).found).toBe(0);
});

it("marks a picture of the conversation as a new one, and leaves that as it was", async () => {
  await page.locator(".composer__text").fill("look at this");
  await page.keyboard.press("Enter");
  const sent = page.locator(".question .pictures__image").first();
  await sent.click();
  await page.getByRole("dialog").getByRole("button", { name: "Mark the picture" }).click();
  await drawing.waitFor();
  await drag([40, 120], [240, 200]);
  await tool("Done").click();
  await inField.waitFor();
  expect((await dots(inField, RED)).found).toBeGreaterThan(600);
  expect((await dots(sent, RED)).found).toBe(0);
  expect(await pair.failures()).toEqual([]);
});
