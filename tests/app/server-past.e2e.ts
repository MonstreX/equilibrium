import { describe, expect, it } from "vitest";
import { claudeProjectKey } from "../../src/main/env/paths";
import type { Project } from "../../src/shared/types";
import { pathInLinux, until } from "./harness";
import { CONNECT_MS, ServerWindow } from "./server-window";
import { onServer, SshStand, whyNoStand } from "./ssh-stand";

const MANY = 1000;

/** The conversations agents have kept on a server, in the same list as those of this computer. */
describe.skipIf(whyNoStand())("conversations on a server", async () => {
  if (whyNoStand()) return;
  const server = await ServerWindow.start("server-past");
  const { stand, stage, gone } = server;
  const { page } = stage;
  const NAME = SshStand.NAME;
  const path = `${stand.home}/work`;
  const stray = `${stand.home}/stray shop`;
  const source = (name: string) => pathInLinux(`${import.meta.dirname}/${name}`);
  let project: Project;

  /** Lines of the shell that write down what Claude Code keeps of a conversation. */
  function save(folder: string, sessionId: string, text: string): string {
    const common = { sessionId, cwd: folder, isSidechain: false, timestamp: "2026-03-02T10:00:00.000Z" };
    const content = [{ type: "text", text: "It is blue now." }];
    const lines = [
      { ...common, type: "user", uuid: "u", parentUuid: null, message: { role: "user", content: text } },
      {
        ...{ ...common, type: "assistant", uuid: "a", parentUuid: "u" },
        message: { id: "m", role: "assistant", model: "claude-old-1", content },
      },
    ];
    const place = `${stand.home}/.claude/projects/${claudeProjectKey(folder)}`;
    const written = lines.map((line) => JSON.stringify(line)).join("\n");
    return `mkdir -p '${place}'\ncat > '${place}/${sessionId}.jsonl' <<'END'\n${written}\nEND\n`;
  }
  onServer(`set -e
cd ${stand.home}
mkdir work 'stray shop'
mkdir -p .claude
echo '{}' > .claude/.credentials.json
tr -d '\\r' < '${source("fake-claude.sh")}' > bin/claude
cp '${source("fake-chat.mjs")}' bin/
chmod +x bin/*
${save(stray, "11111111-1111-4111-8111-111111111111", "paint the shop")}
${save(`${stand.home}/gone`, "22222222-2222-4222-8222-222222222222", "lost words")}`);

  const dialog = () => page.getByRole("dialog", { name: "Session" });
  const row = (text: string) => dialog().locator(".conversation", { hasText: text });
  const system = () => dialog().locator(".system", { hasText: NAME });
  const question = (name: RegExp) => page.getByRole("dialog", { name });
  const words = () => page.getByRole("searchbox");
  const log = () => page.getByRole("log").innerText();
  const field = () => page.getByRole("textbox", { name: "Message", exact: true });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  async function openAll(): Promise<void> {
    await button("Conversations of all projects").click();
    await dialog().waitFor();
  }
  async function closeAll(): Promise<void> {
    await page.keyboard.press("Escape");
    await dialog().waitFor({ state: "detached" });
  }
  async function choose(text: string, action: string): Promise<void> {
    await row(text)
      .getByRole("button", { name: /^Actions for the conversation/ })
      .click();
    await page.locator(".menu:popover-open").getByRole("button", { name: action }).click();
  }

  it("stand in the list of all, under the name of the server", async () => {
    project = await server.addProject(path);
    stand.line.delay = 75;
    await stage.call("openChat", project.id, {});
    await field().fill("hello there");
    await page.keyboard.press("Enter");
    await until("the answer", async () => (await log()).includes("got: hello there"), 20_000);
    await openAll();
    await system().getByText("ready").waitFor({ timeout: 20_000 });
    expect(await system().locator(".system__count").innerText()).toBe("3");
    await row("lost words").getByText("its folder is not there any more").waitFor();
    await row("hello there").getByRole("button", { name: "Show the tab: “hello there”" }).waitFor();
    expect(await row("hello there").innerText()).toContain("work");
    await stage.shot("server-conversations");
    await dialog().getByLabel("Project").selectOption({ label: "work" });
    await until("only its own", async () => (await dialog().locator(".conversation").count()) === 1);
    await dialog().getByLabel("Project").selectOption({ label: "All projects" });
    await row("lost words").waitFor();
  }, 120_000);

  it("are found by what was said in them", async () => {
    await words().fill("BLUE no");
    await until("two", async () => (await dialog().locator(".conversation__quote").count()) === 2);
    await row("paint the shop").getByText("It is blue now.").waitFor();
    await words().fill("");
    await choose("paint the shop", "Look inside");
    const viewer = question(/^paint the shop$/);
    await viewer.getByText("It is blue now.").waitFor();
    expect(await viewer.locator(".facts").innerText()).toContain(stray);
    await page.keyboard.press("Escape");
    await viewer.waitFor({ state: "detached" });
  });

  it("get another name, go into the archive and are deleted there", async () => {
    await choose("lost words", "Rename…");
    await question(/^Rename the conversation$/)
      .getByRole("textbox")
      .fill("The lost shop");
    await page.keyboard.press("Enter");
    await choose("The lost shop", "Put into the archive");
    await row("The lost shop").waitFor({ state: "detached" });
    await dialog().getByLabel("Archive").check();
    await choose("The lost shop", "Take out of the archive");
    await dialog().getByLabel("Archive").uncheck();
    await choose("The lost shop", "Delete…");
    await question(/^Delete the conversation/)
      .getByRole("button", { name: "Delete for good" })
      .click();
    await row("The lost shop").waitFor({ state: "detached" });
    const left = `find ${stand.home}/.claude/projects -name '22222222*.jsonl'`;
    await until("the end of its file", async () => onServer(left) === "");
  });

  it("are handed over within the server, and to no project of this computer", async () => {
    await choose("paint the shop", "Hand over to another agent…");
    const handing = page.getByRole("dialog", { name: "Hand the work over" });
    // The list with its own choice of a project waits behind this page.
    const takers = handing.locator(".form__group").getByLabel("Project").locator("option");
    expect(await takers.allInnerTexts()).toEqual(["work"]);
    await handing.getByRole("button", { name: "Hand over", exact: true }).click();
    await handing.waitFor({ state: "detached" });
    await until("its text", async () => (await field().inputValue()).startsWith("Read HANDOFF.md"));
    const text = onServer(`cat ${path}/HANDOFF.md`);
    expect(text).toContain("paint the shop");
    expect(text).toContain("It is blue now.");
  });

  it("go on in a folder that was no project", async () => {
    await openAll();
    await row("paint the shop").getByRole("button").first().dblclick();
    const adding = question(/^Add the folder as a project/);
    await adding.getByText(stray).waitFor();
    await adding.getByRole("button", { name: "Add and go on" }).click();
    await until("the conversation", async () => (await log()).includes("It is blue now."), 20_000);
    const { projects, activeProjectId } = await stage.call("getState");
    expect(projects.find(({ id }) => id === activeProjectId)).toMatchObject({ path: stray, env: project.env });
  });

  it("can be chosen in a chat that has none yet, and are offered in a project without tabs", async () => {
    const { tabs } = await stage.call("getState");
    for (const { id, projectId } of tabs) if (projectId === project.id) await stage.call("closeTab", id);
    await stage.call("setActiveProject", project.id);
    const last = page.locator(".empty-project__last");
    await last.getByRole("button", { name: /hello there/ }).waitFor();
    await stage.call("openChat", project.id, {});
    await button("Continue a past conversation…").click();
    await row("hello there").getByRole("button").first().press("Enter");
    await until("the conversation", async () => (await log()).includes("got: hello there"), 20_000);
  });

  it("are missing while the server is away, and come back by the arrow", async () => {
    await stage.call("disconnectMachine", (await stage.call("getState")).settings.machines[0].id);
    await gone.waitFor();
    await openAll();
    await system().getByText("not connected").waitFor();
    const note = dialog().getByRole("status").filter({ hasText: "Not everything is shown" });
    expect(await note.innerText()).toContain(NAME);
    expect(await row("hello there").count()).toBe(0);
    await stage.shot("server-conversations-away");
    await system()
      .getByRole("button", { name: `Connect ${NAME} and search in it` })
      .click();
    await row("hello there").waitFor({ timeout: CONNECT_MS });
    await system().getByText("ready").waitFor();
    await closeAll();
  }, 90_000);

  it("are read by the thousand without holding up the keys of a terminal", async () => {
    const place = `${stand.home}/.claude/projects/${claudeProjectKey(`${stand.home}/many`)}`;
    const template = save(`${stand.home}/many`, "33333333-3333-4333-8333-000000000000", "talk number NN");
    onServer(`set -e
${template}
cd ${place}
i=1
while [ $i -lt ${MANY} ]; do
  number=$(printf %012d $i)
  sed "s/000000000000/$number/g; s/NN/$i/" 33333333-3333-4333-8333-000000000000.jsonl > 33333333-3333-4333-8333-$number.jsonl
  i=$((i + 1))
done`);
    await stage.call("setActiveProject", project.id);
    const tab = await server.terminal(project);
    await openAll();
    const count = async () => Number(await system().locator(".system__count").innerText());
    const began = Date.now();
    // The messages go into the index meanwhile. The same call as that of a key, for the window lies over the terminal.
    const slowest = { key: 0 };
    await until(
      "all of them",
      async () => {
        const mark = `k${Date.now()}`;
        const pressed = Date.now();
        await stage.call("termWrite", tab.id, mark);
        await until("the key", async () => (await stage.output(tab)).replaceAll("\n", "").includes(mark));
        slowest.key = Math.max(slowest.key, Date.now() - pressed);
        return (await count()) >= MANY;
      },
      60_000,
    );
    const first = Date.now() - began;
    await closeAll();
    const again = Date.now();
    await openAll();
    await until("the kept ones", async () => (await count()) >= MANY);
    console.log(`${MANY} conversations: ${first} ms, again ${Date.now() - again} ms, slowest key ${slowest.key} ms`);
    expect(Date.now() - again).toBeLessThan(5000);
    expect(slowest.key).toBeLessThan(2000);
    await words().fill("number 777");
    await row("talk number 777").waitFor({ timeout: 20_000 });
    // With words in it the field takes the first Esc for itself.
    await words().fill("");
    await closeAll();
  }, 120_000);

  it("make no defect in the page", () => {
    expect(stage.problems).toEqual([]);
  });
});
