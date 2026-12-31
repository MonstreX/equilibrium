import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { Project, Tab } from "../../src/shared/types";
import { Agent, refOf, serve } from "./browsing";
import { isLinux, pathInLinux, until } from "./harness";
import { ServerWindow } from "./server-window";
import { onServer, whyNoStand } from "./ssh-stand";

/** What a program on the server offers. `/much` has no end and is as fast as the line. */
const SITE = `
import http.server, sys
PAGE = b"""<!doctype html><title>There</title><h1>Goods</h1>
<button onclick="fetch('/more').then((one) => one.text()).then((text) => { out.textContent = text })">Buy</button><p id="out">nothing</p>"""
class Site(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(self, *args): pass
    def do_GET(self):
        self.send_response(200)
        if self.path == "/much":
            self.send_header("connection", "close")
            self.end_headers()
            try:
                while True: self.wfile.write(bytes(65536))
            except OSError: return
        body = b"from the server" if self.path == "/more" else PAGE
        self.send_header("content-type", "text/html")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
server = http.server.ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), Site)
print("Local: http://localhost:%s/" % sys.argv[1])
server.serve_forever()
`;

/** The built-in browser of a project on a server: its pages come from there, also for the agents. */
describe.skipIf(whyNoStand())("the browser of a server", async () => {
  if (whyNoStand()) return;
  // The same port is taken on this computer, by another site.
  const here = await serve((_request, response) => {
    response.writeHead(200, { "content-type": "text/html" }).end("<title>Here</title>");
  });
  afterAll(() => here.close());
  // On Linux the server of the stand is this computer.
  const port = isLinux ? here.port + 1 : here.port;
  const local = `http://localhost:${port}/`;
  const server = await ServerWindow.start("server-browser");
  const { stand, stage } = server;
  const { page } = stage;
  const path = `${stand.home}/work`;
  const source = (name: string) => pathInLinux(join(import.meta.dirname, name));
  onServer(`set -e
cd ${stand.home}
mkdir work .claude
echo '{}' > .claude/.credentials.json
tr -d '\\r' < '${source("fake-claude.sh")}' > bin/in-chat
cp '${source("fake-chat.mjs")}' '${source("fake-mcp.mjs")}' '${source("fake-claude.mjs")}' bin/
cat > bin/claude <<'END'
#!/bin/sh
# One stand-in for chats and questions of the app, another one for terminals.
case "$*" in
  "auth status"|"--version"|"-p "*|*--input-format*) exec "$(dirname "$0")/in-chat" "$@" ;;
  *) exec node "$(dirname "$0")/fake-claude.mjs" "$@" ;;
esac
END
chmod +x bin/claude bin/in-chat
cat > work/site.py <<'END'
${SITE}
END`);
  let project: Project;
  let shell: Tab;
  let site: Tab;
  let chat: Tab;
  const agent = new Agent(stage, () => chat);
  const state = () => stage.call("browserState", site.id);
  const titled = (title: string) => until(title, async () => (await state())?.title === title, 20_000);
  const show = (tab: Tab) => stage.call("setActiveTab", project.id, tab.id);
  const inPage = <T>(code: string): Promise<T> =>
    stage.app.evaluate(
      ({ webContents }, [address, script]) => {
        const found = webContents.getAllWebContents().find((contents) => contents.getURL().startsWith(address));
        return found?.executeJavaScript(script);
      },
      [local, code] as const,
    );
  const words = () => page.locator(".browser__page").innerText();
  const pages = async () => (await stage.call("getState")).tabs.filter(({ kind }) => kind === "browser");

  it("opens an address from the terminal inside of the app, and the page is that of the server", async () => {
    // The usual browser would show the site of this computer, so the setting does not matter here.
    await stage.call("updateSettings", { localLinks: false });
    project = await server.addProject(path);
    shell = await server.terminal(project);
    await stage.type(`python3 -u site.py ${port}`);
    await until("the site", async () => (await stage.output(shell)).includes("Local: http"));
    const link = await page.evaluate(() => {
      const screen = document.querySelector(".terminal--shown .xterm-screen, .xterm-screen") as HTMLElement;
      const { left, top } = screen.getBoundingClientRect();
      return { left, top, height: screen.clientHeight };
    });
    // The rows of the terminal are of one height; the link is in one of the first ones.
    for (let y = link.top + 8; y < link.top + link.height && (await pages()).length === 0; y += 8) {
      await page.mouse.move(link.left + 90, y);
      await page.waitForTimeout(40);
      if (await page.locator(".xterm-cursor-pointer").count()) await page.mouse.click(link.left + 90, y);
    }
    site = await until("the tab", async () => (await pages())[0]);
    await titled("There");
    // The tab gets it from the core on the server, a moment later.
    await until("the title of the tab", async () => (await pages())[0]?.title === "There");
    await stage.shot("server-browser");
  });

  it("lets an agent there open, read and click", async () => {
    chat = await stage.call("openChat", project.id, {});
    expect(await agent.use("open", { url: local }, 20_000)).toContain("Title: There");
    const outline = await agent.use("read");
    expect(outline).toContain('heading "Goods" level=1');
    await agent.use("click", { ref: refOf(outline, "Buy") });
    expect(await agent.use("evaluate", { code: "out.textContent" })).toContain("from the server");
    expect(await agent.use("screenshot")).toMatch(/\[image \d{4,}\]/);
    await agent.rests();
  });

  it("lets an agent in a terminal there do the same", async () => {
    const terminal = await stage.call("openTerminal", project.id, { agent: "claude" });
    const output = () => stage.output(terminal);
    await until("the agent", async () => /messages=/.test(await output()), 20_000);
    await until("the agent rests", async () => (await stage.tabState(terminal)) === "idle");
    await stage.showTab(terminal);
    await stage.type(`browse ${JSON.stringify({ name: "open", arguments: { url: local } })}`);
    await until("the page", async () => (await output()).includes("Title: There"), 20_000);
    await agent.rests();
  });

  it("asks about another site, and the answer reaches the agent", async () => {
    await agent.start("open", { url: "http://shop.invalid/" });
    const asks = page.getByRole("list", { name: "Requests of agents" });
    await asks.getByText("shop.invalid").waitFor();
    await asks.getByRole("button", { name: "Deny" }).click();
    expect(await agent.answer()).toMatch(/not allow|denied|refused/i);
    await asks.getByText("shop.invalid").waitFor({ state: "detached" });
  });

  it("shows nothing of this computer without the connection, and the page again after it", async () => {
    await show(site);
    await server.cut();
    await stage.call("browserAction", site.id, "reload");
    await until("the failure", async () => (await state())?.error !== undefined);
    await until("why", async () => (await words()).includes("is not connected"));
    await stage.shot("server-browser-cut");
    await server.comeBack();
    await until("the page", async () => (await state())?.error === undefined, 20_000);
    await titled("There");
    // And it is alive: another port of this computer leads to the server now.
    await stage.call("browserNavigate", site.id, `${local}again`);
    await until("another page", async () => (await state())?.url === `${local}again`);
    await titled("There");
  });

  it("says that nothing listens at an address of the server", async () => {
    await stage.call("browserNavigate", site.id, `http://localhost:${port + 2}/`);
    await until("the failure", async () => (await state())?.error !== undefined, 20_000);
    expect((await state())?.error).toBe("ERR_CONNECTION_REFUSED");
    expect(await words()).toContain("Does the program there listen at it?");
  });

  it("waits a moment for a program that is just being started", async () => {
    const other = await stage.call("openTerminal", project.id, {});
    await until("the prompt", async () => /[$#]\s*$/.test(await stage.output(other)), 20_000);
    await stage.call("termWrite", other.id, `sleep 1; python3 -u site.py ${port + 2}\r`);
    await stage.call("browserNavigate", site.id, `http://localhost:${port + 2}/`);
    await titled("There");
    expect((await state())?.error).toBeUndefined();
  });

  it("loads without an end, and the terminal still takes the keys", async () => {
    await stage.call("browserNavigate", site.id, local);
    await titled("There");
    const typing = await stage.call("openTerminal", project.id, {});
    await stage.showTab(typing);
    await until("the prompt", async () => /[$#]\s*$/.test(await stage.output(typing)), 20_000);
    const echo = async (word: string) => {
      const begin = Date.now();
      await stage.call("termWrite", typing.id, `echo ${word}''-done\r`);
      await until(word, async () => (await stage.output(typing)).includes(`${word}-done`), 20_000);
      return Date.now() - begin;
    };
    const quiet = await echo("quiet");
    await inPage(`got = 0; halt = false; fetch("/much").then(async ({ body }) => {
      const reader = body.getReader();
      while (!halt) got += (await reader.read()).value.length;
      await reader.cancel();
    }); 0`);
    const loaded = () => inPage<number>("got");
    await until("the download", async () => (await loaded()) > 20_000_000, 20_000);
    const [before, begin] = [await loaded(), Date.now()];
    const busy = [await echo("one"), await echo("two"), await echo("three")];
    const speed = ((await loaded()) - before) / 1000 / (Date.now() - begin);
    console.info(`Keys: ${quiet} ms, during a download of ${speed.toFixed(0)} MB/s: ${busy.join(", ")} ms`);
    await inPage("halt = true");
    expect(Math.max(...busy)).toBeLessThan(3000);
  });

  it("says who has to allow it when the server passes no connections on", async () => {
    onServer(`cd ${stand.folder}; sed -i 's/^ssh-/no-port-forwarding ssh-/' keys`);
    await show(site);
    await server.cut();
    await server.comeBack();
    await stage.call("browserNavigate", site.id, local);
    await until("why", async () => (await words()).includes("AllowTcpForwarding"), 20_000);
    await stage.shot("server-browser-forbidden");
  });
});
