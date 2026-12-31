import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { until } from "./harness";
import { CONNECT_MS, NODES, ServerWindow } from "./server-window";
import { onServer, SshStand, whyNoStand } from "./ssh-stand";

/** The way of a user to a server that the app does not know yet. */
describe.skipIf(whyNoStand())("adding a server", async () => {
  if (whyNoStand()) return;
  const server = await ServerWindow.start("server-add");
  const { stand, stage, dialog, question, folder } = server;
  const { page } = stage;
  const settings = page.getByRole("dialog", { name: "Settings" });
  const machines = async () => (await stage.call("getState")).settings.machines;
  const cancel = () => dialog.getByRole("button", { name: "Cancel" }).click();

  it("says what is wrong with an address, and keeps no server that it could not reach", async () => {
    await server.openMenu("Add a server…");
    const [address, connect] = [dialog.getByLabel("Address"), dialog.getByRole("button", { name: "Connect" })];
    // From the settings of `ssh`, where the user has it already.
    await dialog.locator(`datalist option[value="${SshStand.NAME}"]`).waitFor({ state: "attached" });
    await address.fill("ssh -oProxyCommand=calc me@server");
    await dialog.getByText("The option -oProxyCommand=calc is not taken over").waitFor();
    expect(await connect.isDisabled()).toBe(true);
    await address.fill("two words");
    await dialog.getByText("This is no address").waitFor();
    expect(await connect.isDisabled()).toBe(true);

    // Nobody listens there.
    await server.tryAddress("me@127.0.0.1:1");
    await dialog.getByText("Could not connect").waitFor({ timeout: 25_000 });
    await dialog.getByText(/accepts no SSH connection|does not answer/).waitFor();
    await stage.shot("server-wrong");
    await cancel();
    await until("the list is as before", async () => (await machines()).length === 0);
  });

  it("asks about a server that is not known, and sets itself up only after a yes", async () => {
    await server.openMenu("Add a server…");
    await server.tryAddress(SshStand.NAME);
    await question.getByText(/SHA256:/).waitFor({ timeout: 20_000 });
    await stage.shot("server-question");
    // Closed without an answer.
    await page.keyboard.press("Escape");
    await dialog.getByText("Not connected").waitFor();
    // What was typed is still there.
    expect(await dialog.getByLabel("Address").inputValue()).toBe(SshStand.NAME);
    expect(existsSync(stand.known)).toBe(false);
    expect(onServer(`ls -A ${stand.home} | grep -c equilibrium || true`)).toBe("0");

    await server.watch();
    await dialog.getByRole("button", { name: "Connect", exact: true }).click();
    // Behind the question are all steps, the login as the present one.
    const steps = page.getByRole("dialog", { name: `Connecting to ${SshStand.NAME}` }).getByRole("listitem");
    await question.getByRole("button", { name: "Trust it and connect" }).waitFor({ timeout: 20_000 });
    expect(await steps.count()).toBe(4);
    expect(await steps.first().getAttribute("aria-current")).toBe("step");
    // So slow that the copying can be looked at.
    stand.line.delay = 60;
    await question.getByRole("button", { name: "Trust it and connect" }).click();
    await steps.getByText(/^\d+ of \d+ MB$/).waitFor({ timeout: 20_000 });
    await stage.shot("server-steps");
    stand.line.delay = 0;
    // The folders of the server follow at once.
    await folder.waitFor({ timeout: CONNECT_MS });
    expect(await server.stages()).toEqual(["connecting", "installing", "online"]);
    const load = existsSync(NODES) ? [] : ["load"];
    expect(await server.steps()).toEqual(["login", ...load, "copy", "start"]);
    await stage.shot("server-folder");
    await page.keyboard.press("Escape");
    expect(await machines()).toMatchObject([{ name: SshStand.NAME, address: SshStand.NAME, login: "auto" }]);
    // Nobody else there may look into it.
    const own = `${stand.home}/.equilibrium`;
    expect(onServer(`stat -c %a ${own} ${server.data()} ${own}/app/* | sort -u`)).toBe("700");
    expect(onServer(`ls -d ${own}/new.* 2>/dev/null | wc -l`)).toBe("0");
  }, 120_000);

  it("tells the step in the settings, where the server is a line", async () => {
    await page.keyboard.press("Control+Comma");
    await settings.getByRole("button", { name: "Servers", exact: true }).click();
    const [{ id }] = await machines();
    await stage.call("stopMachine", id);
    await settings.getByText("Not connected").waitFor();
    onServer(`rm -rf ${stand.home}/.equilibrium`);
    stand.line.delay = 60;
    await settings.getByRole("button", { name: `Connect: ${SshStand.NAME}` }).click();
    await settings.getByText(/^Copy the app to the server: \d+ of \d+ MB$/).waitFor({ timeout: 20_000 });
    await stage.shot("server-line");
    stand.line.delay = 0;
    await settings.getByText("Connected", { exact: true }).waitFor({ timeout: CONNECT_MS });
  }, 90_000);

  it("connects the second time without another installation", async () => {
    await settings.getByRole("button", { name: `Disconnect: ${SshStand.NAME}` }).click();
    await settings.getByText("Not connected").waitFor();
    await server.watch();
    await settings.getByRole("button", { name: `Connect: ${SshStand.NAME}` }).click();
    await settings.getByText("Connected", { exact: true }).waitFor({ timeout: 20_000 });
    expect(await server.stages()).toEqual(["connecting", "online"]);
    await stage.shot("server-settings");
    await settings.getByRole("button", { name: `Remove: ${SshStand.NAME}` }).click();
    await settings.getByText("No servers yet.").waitFor();
    await page.keyboard.press("Escape");
  }, 60_000);

  it("takes the whole command of a terminal, with a key that has a phrase", async () => {
    const key = stand.newKey("phrased", "open sesame");
    stand.allow(key);
    await server.openMenu("Add a server…");
    await dialog.getByLabel("Name in the app").fill("Work");
    await server.tryAddress(`ssh -p ${stand.line.port} -i "${key}" ${stand.user}@127.0.0.1`);
    const answer = question.getByLabel("Password or phrase");
    await answer.waitFor({ timeout: 20_000 });
    await answer.fill("wrong");
    await page.keyboard.press("Enter");
    // It asks once more, and the field is empty again.
    await until("the next question", async () => (await answer.inputValue().catch(() => "wrong")) === "", 20_000);
    await answer.fill("open sesame");
    await page.keyboard.press("Enter");
    await folder.waitFor({ timeout: CONNECT_MS });
    expect(await folder.getByRole("heading").first().innerText()).toBe("Folder in Work");
    await page.keyboard.press("Escape");
    expect(JSON.stringify(await stage.call("getState"))).not.toContain("sesame");
  }, 90_000);

  it("offers a server that is connected for a new project, too", async () => {
    await server.openMenu("Create project…");
    const create = page.getByRole("dialog", { name: "New project" });
    await create.getByRole("combobox", { name: "System" }).selectOption({ label: "Work" });
    await create.getByRole("textbox", { name: "Name of the project and its folder" }).fill("fresh");
    const place = create.getByRole("textbox", { name: "Create in the folder" });
    await until("the home folder there", async () => (await place.inputValue()) === stand.home);
    await create.getByRole("button", { name: "Create", exact: true }).click();
    await server.card("fresh").getByText("Work").waitFor();
    expect(onServer(`[ -d ${stand.home}/fresh ] && echo there`)).toBe("there");
  });

  it("has made no defect in the page", () => {
    expect(stage.problems).toEqual([]);
  });
});
