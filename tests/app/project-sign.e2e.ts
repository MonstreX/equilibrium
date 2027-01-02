import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "vitest";
import { startStage, until } from "./harness";

const stage = await startStage("project-sign", (home) => {
  mkdirSync(join(home, ".claude"));
  writeFileSync(join(home, ".claude", ".credentials.json"), "{}");
});
const { page, project, linuxProject } = stage;
const card = page.locator(`.project[data-sort-id="${project.id}"]`);
const sign = (state: string) => card.locator(`.project-sign--${state}`);
async function say(text: string): Promise<void> {
  const field = page.getByRole("textbox", { name: "Message", exact: true });
  await field.fill(text);
  await field.press("Enter");
}

it("shows on the icon of a project what its agents do", async () => {
  assert.equal(await card.locator(".project-sign").count(), 0, "a project without agents has no sign");
  const { id } = await stage.call("openChat", project.id, {});
  await sign("paused").waitFor();
  await stage.shot("project-sign-paused");
  await say("slow");
  await sign("working").waitFor();
  assert.equal(await sign("working").getAttribute("title"), "Agents at work: 1");
  await stage.shot("project-sign-working");
  // The light goes from one of the eight squares to the next.
  const brightest = () =>
    sign("working")
      .locator(".snake__cube")
      .evaluateAll((all) => {
        const light = all.map((one) => Number(getComputedStyle(one).opacity));
        return `${light.indexOf(Math.max(...light))} of ${light.length}`;
      });
  const before = await brightest();
  assert.match(before, /of 8$/);
  await until("the light moves", async () => (await brightest()) !== before);
  // The other signs the user can choose turn in the same place.
  const before2 = await sign("working").boundingBox();
  await stage.call("updateSettings", { chatLoader: "ring" });
  await sign("working").locator(".loader--ring").waitFor();
  await stage.shot("project-sign-ring");
  await stage.call("updateSettings", { chatLoader: "balls" });
  await until("five balls", async () => (await sign("working").locator(".loader__ball").count()) === 5);
  assert.deepEqual(await sign("working").boundingBox(), before2);
  await stage.shot("project-sign-balls");
  await stage.call("updateSettings", { chatLoader: "squares" });
  // The user sees the end of this answer.
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await sign("paused").waitFor();

  // This one ends while they are in another project.
  await say("background");
  await stage.call("setActiveProject", linuxProject.id);
  await sign("finished").waitFor();
  await stage.shot("project-sign-finished");
  await stage.call("setActiveTab", project.id, id);
  await sign("background").waitFor();
  await stage.shot("project-sign-background");
  await say("settle");
  await sign("paused").waitFor();

  await say("write");
  await sign("attention").waitFor();
  await stage.shot("project-sign-attention");
  // A wave goes out from it again and again.
  const wave = () => sign("attention").evaluate((element) => getComputedStyle(element, "::after").scale);
  const first = await wave();
  await until("the wave moves", async () => (await wave()) !== first);
  assert.deepEqual(stage.problems, []);
});
