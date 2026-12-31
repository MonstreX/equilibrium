import { afterAll, describe, expect, it } from "vitest";
import { onServer, SshStand, whyNoStand } from "./ssh-stand";

/** The stand itself: the tests of the servers are worth only as much as it is. */
const reason = whyNoStand();
if (reason) console.warn(`No tests with a server over SSH: ${reason}`);

describe.skipIf(reason)("the server of the tests", async () => {
  const stand = reason ? undefined : await SshStand.start();
  if (!stand) return;
  const { line } = stand;
  let isGone = false;
  afterAll(() => {
    if (!isGone) stand.end();
  });

  it("has a home folder of its own, where only stand-ins answer for the agents", async () => {
    const { code, stdout, stderr } = await stand.ssh('echo "$HOME"; for one in claude codex opencode; do $one; done');
    expect(stderr).not.toMatch(/denied/i);
    expect(code).toBe(0);
    const agents = ["claude", "codex", "opencode"].map((name) => `stand-in for ${name}`);
    expect(stdout.trim().split("\n")).toEqual([stand.home, ...agents]);
    // The files of the system set PATH anew for a login shell.
    const login = await stand.ssh('"$SHELL" -l -i -c "command -v claude codex opencode"');
    const places = ["claude", "codex", "opencode"].map((name) => `${stand.home}/bin/${name}`);
    // Before it some systems greet their user.
    expect(login.stdout.trim().split("\n").slice(-3)).toEqual(places);
  });

  it("answers later over a slow line", async () => {
    line.delay = 100;
    const begin = Date.now();
    expect((await stand.ssh("echo ready")).stdout.trim()).toBe("ready");
    // The keys and the login need several ways there and back.
    expect(Date.now() - begin).toBeGreaterThan(800);
    line.delay = 0;
  });

  it("keeps what is on its way while the line is silent", async () => {
    const answer = stand.ssh("sleep 1; echo ready");
    await new Promise((resolve) => setTimeout(resolve, 700));
    line.freeze();
    let isOver = false;
    void answer.then(() => {
      isOver = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 2000));
    expect(isOver).toBe(false);
    line.thaw();
    expect((await answer).stdout.trim()).toBe("ready");
  });

  it("breaks connections and lets nobody in while it is down", async () => {
    const work = stand.ssh("sleep 20");
    await new Promise((resolve) => setTimeout(resolve, 1500));
    line.isDown = true;
    line.cut();
    expect((await work).code).not.toBe(0);
    expect((await stand.ssh("echo ready")).code).not.toBe(0);
    line.isDown = false;
    expect((await stand.ssh("echo ready")).stdout.trim()).toBe("ready");
  });

  it("leaves nothing behind, also not what goes on without a connection", async () => {
    await stand.ssh("setsid sleep 4242 > /dev/null 2>&1 < /dev/null &");
    const sleeps = () => onServer("pgrep -f '^[s]leep 4242$' | wc -l");
    expect(sleeps()).toBe("1");
    isGone = stand.end();
    expect(isGone).toBe(true);
    expect(sleeps()).toBe("0");
  });
});
