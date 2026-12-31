import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect, createServer, type Server, type Socket } from "node:net";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { run } from "../../src/main/env/exec";
import { by, DISTRO, isLinux, until } from "./harness";

/**
 * A server with SSH for the live tests, without administrator rights: on Windows in the system of WSL, on Linux beside the
 * tests. Its user has an empty home folder with stand-ins for the agents, so the agents and profiles of the person at the
 * computer are out of reach. Between it and `ssh` is a line that can be slow, silent or broken.
 */

const SSHD = "/usr/sbin/sshd";
const START_MS = 10_000;
const ATTEMPTS = 5;
const forward = (path: string): string => path.replaceAll("\\", "/");
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs a script on the computer with the server. As the input of the shell: nothing on the way changes its signs. */
export function onServer(script: string): string {
  const [file, args] = by<[string, string[]]>(["wsl.exe", ["-d", DISTRO, "--exec", "sh", "-s"]], ["sh", ["-s"]]);
  return execFileSync(file, args, { input: script, encoding: "utf8" }).trim();
}

/** Why there can be no such server here, if so. */
export function whyNoStand(): string | undefined {
  try {
    return onServer(`[ -x ${SSHD} ] && echo yes || echo no`) === "yes" ? undefined : `${SSHD} is missing`;
  } catch (error) {
    return (error as Error).message;
  }
}

const tools = by(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "OpenSSH"), "/usr/bin");
const tool = (name: string): string => join(tools, by(`${name}.exe`, name));

/** What goes to one side of a connection, in its order however the delay changes. */
class Direction {
  private turn = Promise.resolve();
  private readonly held: Buffer[] = [];

  constructor(
    from: Socket,
    private readonly to: Socket,
    private readonly line: Line,
  ) {
    from.on("data", (data) => {
      const due = Date.now() + line.delay;
      this.turn = this.turn
        // The shortest wait of Windows is 16 ms, which would make a line without any delay a very slow one.
        .then(() => (due > Date.now() ? pause(due - Date.now()) : undefined))
        .then(() => this.pass(data));
    });
  }

  private pass(data: Buffer): void {
    if (this.line.isFrozen) this.held.push(data);
    else if (!this.to.destroyed) this.to.write(data);
  }

  thaw(): void {
    for (const data of this.held.splice(0)) this.pass(data);
  }
}

/** The network between this computer and the server. */
export class Line {
  /** Milliseconds each way. */
  delay = 0;
  isFrozen = false;
  /** Nobody can connect. */
  isDown = false;
  port = 0;
  private readonly sockets = new Set<Socket>();
  private readonly directions = new Set<Direction>();
  private readonly server: Server;

  constructor(target: () => number) {
    this.server = createServer((near) => {
      if (this.isDown) {
        near.destroy();
        return;
      }
      const far = connect(target(), "127.0.0.1");
      const pairs: [Socket, Socket][] = [
        [near, far],
        [far, near],
      ];
      for (const [from, to] of pairs) {
        const direction = new Direction(from, to, this);
        this.sockets.add(from);
        this.directions.add(direction);
        from.on("error", () => undefined);
        from.on("close", () => {
          this.sockets.delete(from);
          this.directions.delete(direction);
          to.destroy();
        });
      }
    });
  }

  async open(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.port = (this.server.address() as { port: number }).port;
  }

  /** Nothing arrives any more, and nobody is told: a cable that was pulled out, a computer that sleeps. */
  freeze(): void {
    this.isFrozen = true;
  }

  thaw(): void {
    this.isFrozen = false;
    for (const direction of this.directions) direction.thaw();
  }

  /** Ends all connections. New ones are possible as long as the line is not down. */
  cut(): void {
    for (const socket of this.sockets) socket.destroy();
  }

  close(): void {
    this.isDown = true;
    this.cut();
    this.server.close();
  }
}

/** Whether an SSH server answers there. WSL takes connections for ports nobody listens at. */
function greets(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect(port, "127.0.0.1");
    const done = (isThere: boolean) => {
      socket.destroy();
      resolve(isThere);
    };
    socket.setTimeout(1000, () => done(false));
    socket.once("data", (data) => done(String(data).startsWith("SSH-")));
    socket.once("error", () => done(false));
    socket.once("close", () => done(false));
  });
}

/** Ends what runs with the home folder of the stand, and the server with its sessions. Found by numbers, never by a name. */
const endScript = (folder: string) => `
number=$(cat ${folder}/pid 2>/dev/null)
sessions=
if [ -n "$number" ]; then
  for one in /proc/[0-9]*; do
    [ "$(awk '/^PPid:/ { print $2 }' "$one/status" 2>/dev/null)" = "$number" ] && sessions="$sessions \${one#/proc/}"
  done
fi
for one in /proc/[0-9]*; do
  [ -r "$one/environ" ] && cat "$one/environ" 2>/dev/null | tr '\\0' '\\n' | grep -qx 'HOME=${folder}/home' && sessions="$sessions \${one#/proc/}"
done
for one in $number $sessions; do kill -9 "$one" 2>/dev/null; done
rm -rf ${folder}
[ ! -e ${folder} ] && echo gone`;

export class SshStand {
  /** The name of the server in the file `config`. */
  static readonly NAME = "stand";
  readonly line: Line;
  /** On the server. */
  readonly folder: string;
  readonly home: string;
  /** On this computer, for `ssh -F` and `ADE_SSH_CONFIG`. */
  readonly config: string;
  readonly known: string;
  readonly key: string;
  readonly user: string;
  private readonly own = mkdtempSync(join(tmpdir(), "ade-ssh-"));
  private port = 0;
  private log = "";

  private constructor() {
    this.line = new Line(() => this.port);
    this.folder = onServer("mktemp -d /tmp/ade-ssh-XXXXXX");
    this.home = `${this.folder}/home`;
    this.user = onServer("id -un");
    this.config = join(this.own, "config");
    this.known = join(this.own, "known");
    this.key = this.newKey("key", "");
  }

  static async start(): Promise<SshStand> {
    const stand = new SshStand();
    try {
      stand.prepare();
      await stand.serve();
      await stand.line.open();
      stand.writeConfig();
    } catch (error) {
      stand.end();
      throw error;
    }
    return stand;
  }

  /** A pair of keys; the server knows it from `allow` on. */
  newKey(name: string, phrase: string): string {
    const file = join(this.own, name);
    execFileSync(tool("ssh-keygen"), ["-q", "-t", "ed25519", "-N", phrase, "-C", name, "-f", file]);
    // The `ssh` of Windows refuses a key that others can read.
    if (!isLinux) execFileSync("icacls", [file, "/inheritance:r", "/grant:r", `${userInfo().username}:F`]);
    return file;
  }

  allow(key: string): void {
    const line = readFileSync(`${key}.pub`, "utf8").trim();
    onServer(`echo '${line}' >> ${this.folder}/keys; chmod 600 ${this.folder}/keys`);
  }

  /** Without the key only what `ssh` finds by itself is offered to the server, and that is nothing here. */
  writeConfig(key: string | null = this.key): void {
    const lines = [
      // The second one is another name for the same server.
      `Host ${SshStand.NAME} ${SshStand.NAME}-again`,
      "  HostName 127.0.0.1",
      `  Port ${this.line.port}`,
      `  User ${this.user}`,
      ...(key === null ? [] : [`  IdentityFile "${forward(key)}"`]),
      "Host *",
      "  IdentitiesOnly yes",
      `  UserKnownHostsFile "${forward(this.known)}"`,
    ];
    writeFileSync(this.config, `${lines.join("\n")}\n`);
  }

  private prepare(): void {
    this.allow(this.key);
    // The files of the system set PATH anew for a login shell. The agents of the user may be on that one.
    const path = `${this.home}/bin:/usr/bin:/bin`;
    onServer(`set -e
cd ${this.folder}
chmod 700 .
ssh-keygen -q -t ed25519 -N '' -f host
mkdir -p home/bin
echo "PATH='${path}'" > home/.profile
cat > enter <<'END'
#!/bin/sh
# In place of the command of the client: the same command with another home folder.
export HOME='${this.home}' PATH='${path}'
cd "$HOME"
exec "$SHELL" -c "$SSH_ORIGINAL_COMMAND"
END
for agent in claude codex opencode; do
  printf '#!/bin/sh\\necho "stand-in for %s"\\n' $agent > home/bin/$agent
done
chmod 755 enter home/bin/*
node=${by("$(bash -lic 'command -v node' 2>/dev/null | tail -n 1)", `'${process.execPath}'`)}
[ -z "$node" ] || ln -s "$node" home/bin/node`);
  }

  private async serve(): Promise<void> {
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      this.port = 20_000 + Math.floor(Math.random() * 10_000);
      const { folder, port } = this;
      const options = Object.entries({
        ListenAddress: "127.0.0.1",
        AuthorizedKeysFile: `${folder}/keys`,
        ForceCommand: `${folder}/enter`,
        StrictModes: "no",
        UsePAM: "no",
        PidFile: "none",
        PasswordAuthentication: "no",
      }).map(([name, value]) => `-o ${name}=${value}`);
      const line = `echo $$ > ${folder}/pid; exec ${SSHD} -D -e -f /dev/null -p ${port} -h ${folder}/host ${options.join(" ")}`;
      const [file, args] = by<[string, string[]]>(["wsl.exe", ["-d", DISTRO, "--exec", "sh", "-s"]], ["sh", ["-s"]]);
      const server = spawn(file, args, { windowsHide: true, stdio: ["pipe", "ignore", "pipe"] });
      let isOver = false;
      server.once("close", () => {
        isOver = true;
      });
      server.stderr.on("data", (data) => {
        this.log += data;
      });
      server.stdin.end(line);
      const answer = async () => ((await greets(port)) ? "there" : isOver && "over");
      if ((await until("the server of the stand", answer, START_MS)) === "there") return;
    }
    throw new Error(`The server of the stand does not start: ${this.log}`);
  }

  /** Runs a line over SSH beside the app, as the user of the server. */
  async ssh(line: string, timeout = 20_000) {
    const known = `UserKnownHostsFile=${forward(join(this.own, "known-beside"))}`;
    const options = ["-F", this.config, "-o", "BatchMode=yes", "-o", known, "-o", "StrictHostKeyChecking=accept-new"];
    return run(tool("ssh"), [...options, SshStand.NAME, line], { timeout });
  }

  /** `false` if something is left on the server. */
  end(): boolean {
    this.line.close();
    const isGone = onServer(endScript(this.folder)) === "gone";
    rmSync(this.own, { recursive: true, force: true, maxRetries: 5 });
    return isGone;
  }
}
