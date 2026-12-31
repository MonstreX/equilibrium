import { randomBytes, randomUUID } from "node:crypto";
import { createServer, type Server, type Socket } from "node:net";
import type { MachineQuestion } from "@shared/machines";
import type { Vars } from "../env/exec";
import { host } from "../env/host";

const LONGEST_QUESTION = 20_000;

/** Whoever may ask at the moment: one connection to one machine. */
interface Asker {
  machineId: string;
  /** The user does not want to answer. Called while `ssh` still waits, so it can be ended before it goes on. */
  refused(): void;
  hasTold: boolean;
}

/** The right of a connection to ask. */
export interface Allowed {
  vars: Vars;
  /** The user has typed a password or a phrase for it. */
  hasTold(): boolean;
  stop(): void;
}

/** `prompt`: what `ssh` says about the question; it says nothing about the one for an unknown machine. */
function kindOf(text: string, prompt: unknown): MachineQuestion["kind"] {
  if (prompt === "none") return "notice";
  return prompt === "confirm" || /\(yes\/no/.test(text) ? "confirm" : "secret";
}

/**
 * `ssh` starts a program when it has to ask for something: this app itself, with a small script that passes the question
 * on through a pipe (`resources/ssh/ask.cjs`). The answers go back the same way and are kept nowhere.
 */
export class Questions {
  private readonly pipe = host.channel(`ade-ask-${randomBytes(16).toString("hex")}`);
  private readonly askers = new Map<string, Asker>();
  private readonly open = new Map<string, { question: MachineQuestion; socket: Socket; asker: Asker }>();
  private isDeaf = false;
  private server: Server | undefined;
  private listening: Promise<void> | undefined;

  constructor(
    private readonly script: string,
    /** All that wait for an answer now. */
    private readonly changed: (questions: MachineQuestion[]) => void,
  ) {}

  async allow(machineId: string, refused: () => void): Promise<Allowed> {
    this.listening ??= this.listen();
    await this.listening;
    const key = randomBytes(32).toString("hex");
    const asker: Asker = { machineId, refused, hasTold: false };
    this.askers.set(key, asker);
    const vars = {
      ...{ SSH_ASKPASS: process.execPath, SSH_ASKPASS_REQUIRE: "force", ELECTRON_RUN_AS_NODE: "1" },
      NODE_OPTIONS: `--require ${JSON.stringify(this.script.replaceAll("\\", "/"))}`,
      // In Linux the name begins with a zero byte, which no variable can hold.
      ADE_ASK: `${this.pipe.replace("\0", "@")}\n${key}`,
    };
    const stop = () => {
      this.askers.delete(key);
      for (const one of [...this.open.values()]) if (one.asker === asker) one.socket.destroy();
    };
    return { vars, hasTold: () => asker.hasTold, stop };
  }

  /** `null`: the user does not want to answer, and the connection is given up. */
  answer(id: string, answer: string | null): void {
    const { socket, asker, question } = this.open.get(id) ?? {};
    if (!socket || !asker) return;
    if (answer === null) {
      asker.refused();
      socket.destroy();
    } else {
      asker.hasTold ||= question?.kind === "secret";
      socket.end(JSON.stringify(answer));
    }
    this.forget(id);
  }

  /** From now on nobody is there to answer. */
  refuseAll(): void {
    this.isDeaf = true;
    for (const id of [...this.open.keys()]) this.answer(id, null);
  }

  close(): void {
    this.refuseAll();
    this.server?.close();
  }

  private listen(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.server = createServer((socket) => this.receive(socket));
      this.server.once("error", reject);
      this.server.listen(this.pipe, resolve);
    });
  }

  private receive(socket: Socket): void {
    let text = "";
    socket.setEncoding("utf8");
    socket.on("error", () => undefined);
    socket.on("data", (more) => {
      text += more;
      const end = text.indexOf("\n");
      if (end < 0 && text.length <= LONGEST_QUESTION) return;
      socket.removeAllListeners("data");
      if (end < 0 || !this.ask(socket, text.slice(0, end))) socket.destroy();
    });
  }

  private ask(socket: Socket, line: string): boolean {
    let said: { key?: unknown; text?: unknown; prompt?: unknown };
    try {
      said = JSON.parse(line);
    } catch {
      return false;
    }
    const asker = this.askers.get(String(said.key));
    if (!asker || typeof said.text !== "string") return false;
    if (this.isDeaf) {
      asker.refused();
      return false;
    }
    const id = randomUUID();
    const question = { id, machineId: asker.machineId, text: said.text, kind: kindOf(said.text, said.prompt) };
    this.open.set(id, { question, socket, asker });
    // `ssh` does not wait any more.
    socket.once("close", () => this.forget(id));
    this.tell();
    return true;
  }

  private forget(id: string): void {
    if (this.open.delete(id)) this.tell();
  }

  private tell(): void {
    this.changed([...this.open.values()].map(({ question }) => question));
  }
}
