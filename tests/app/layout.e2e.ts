import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { setLanguage, t } from "../../src/shared/texts";
import { startStage } from "./harness";
import { overlaps } from "./overlaps";

/** Nothing lies on anything else in any language, in the usual window and in the smallest one. */
const stage = await startStage("layout", (home) => {
  for (const name of [".claude", ".claude-work"]) {
    mkdirSync(join(home, name));
    writeFileSync(join(home, name, ".credentials.json"), "{}");
  }
});
const { page } = stage;
const size = (width: number, height: number) =>
  stage.app.evaluate(
    ({ BrowserWindow }, to) => BrowserWindow.getAllWindows()[0].setSize(to[0], to[1]),
    [width, height],
  );

it("notices words under a control, but not under a menu", async () => {
  expect(await overlaps(page)).toEqual([]);
  await page.evaluate(() => {
    const box = document.createElement("section");
    box.id = "trial";
    box.innerHTML = `<p style="inline-size: 200px">Words of a setting</p><select style="margin-block-start: -20px; display: block"><option>Its value`;
    document.body.prepend(box);
  });
  expect(await overlaps(page)).toEqual(["p. “Words of a setting” and select. “Its value”"]);
  await page.evaluate(() => {
    const field = document.querySelector<HTMLElement>("#trial select");
    if (field) field.style.position = "absolute";
  });
  expect(await overlaps(page)).toEqual([]);
  // A row that is a button, with another one on it: first beside its words, then on them.
  const row = (place: string) =>
    page.evaluate((margin) => {
      const box = document.querySelector("#trial");
      if (box)
        box.innerHTML = `<button style="display: block; inline-size: 300px; block-size: 30px; text-align: start"><span>Words of a row</span></button>
          <button style="display: block; position: relative; margin: -28px 0 0 ${margin}">Chat</button>`;
    }, place);
  await row("200px");
  expect(await overlaps(page)).toEqual([]);
  await row("20px");
  expect(await overlaps(page)).toContain("button. “Chat” and span. “Words of a row”");
  await page.evaluate(() => document.querySelector("#trial")?.remove());
});

describe.each(["en", "ru"] as const)("in the language %s", (language) => {
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const found: string[] = [];
  /** Lists of the settings that have no room for their longest words. */
  const narrow = () =>
    page.locator(".setting__control > select").evaluateAll((all) =>
      all.flatMap((list) => {
        const whole = list.cloneNode(true) as HTMLSelectElement;
        Object.assign(whole.style, { position: "absolute", inlineSize: "max-content", maxInlineSize: "none" });
        list.after(whole);
        const [is, wants] = [list, whole].map((one) => one.getBoundingClientRect().width);
        whole.remove();
        return is + 1 < wants ? [`${list.textContent?.slice(0, 60)} is ${is} wide and wants ${wants}`] : [];
      }),
    );
  const look = async (what: string) => {
    await page.waitForTimeout(150);
    found.push(...(await narrow()).map((list) => `${what}: ${list}`));
    found.push(...(await overlaps(page)).map((pair) => `${what}: ${pair}`));
  };

  it.each([
    [1360, 860],
    [640, 700],
  ])(
    "the settings and the windows for sessions and servers, %d wide",
    async (width, height) => {
      const address = "a-server-with-a-rather-long-name.example.com";
      const machines = [{ id: "far", name: "Far", address, login: "auto" as const }];
      found.length = 0;
      setLanguage(language);
      const words = t();
      await stage.call("updateSettings", { language, machines });
      await size(width, height);
      await button(words.settings.title).click();
      const dialog = page.getByRole("dialog", { name: words.settings.title });
      const pages = await dialog.locator(".settings__page").allInnerTexts();
      expect(pages.length).toBeGreaterThan(8);
      for (const name of pages) {
        await dialog.locator(".settings__page").getByText(name, { exact: true }).click();
        const list = dialog.locator(".settings__list");
        // The page is longer than its window.
        for (let isEnd = false; !isEnd; ) {
          await look(name);
          isEnd = await list.evaluate((one) => {
            const before = one.scrollTop;
            one.scrollTop += one.clientHeight * 0.8;
            return one.scrollTop === before;
          });
        }
      }
      await dialog.locator(".settings__page").getByText(words.settings.pages.machines, { exact: true }).click();
      await stage.shot(`layout-servers-${language}-${width}`);
      await dialog.getByRole("button", { name: words.servers.add }).click();
      const server = page.getByRole("dialog", { name: words.servers.title });
      await server.waitFor();
      await look("a new server");
      await page.keyboard.press("Escape");
      await server.waitFor({ state: "detached" });
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });

      await button(words.past.all).click();
      const session = page.getByRole("dialog", { name: words.session.title });
      await session.waitFor();
      await look("conversations");
      await session.getByText(words.session.pages.new, { exact: true }).click();
      await session.locator(".worker").first().waitFor();
      await look("a new session");
      await page.keyboard.press("Escape");
      await session.waitFor({ state: "detached" });
      await look("the window");
      expect(found).toEqual([]);
    },
    60_000,
  );
});
