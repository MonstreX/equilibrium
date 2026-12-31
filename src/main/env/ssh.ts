import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { open, readFile } from "node:fs/promises";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Login, Target } from "@shared/machines";
import { t } from "@shared/texts";
import { cleanEnv, type Vars } from "./exec";
import { exists, findOnPath } from "./on-path";

export type Connection = ChildProcessWithoutNullStreams;

/** That of Windows first: with the one of Git every key waits for 16 ms (ADR-0015). */
export function findSsh(): string | undefined {
  const own = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "OpenSSH", "ssh.exe");
  if (process.platform === "win32" && exists(own)) return own;
  return findOnPath(process.platform === "win32" ? "ssh.exe" : "ssh")[0];
}

/** Tests have their own keys and known servers. */
const ownConfig = (): string | undefined => process.env.ADE_SSH_CONFIG;

/** After this time without an answer the server counts as out of reach. */
const CONNECT_S = 15;
/** `ssh` itself ends a connection on which the server has been silent for four times this long. */
const ALIVE_S = 15;

export interface Way extends Target {
  login: Login;
  /** A free port of this computer: what goes there comes out on the server (SOCKS). */
  socks?: number;
}

/** Another program may take it before `ssh` does; then `ssh` says so and goes on without it. */
export function freePort(): Promise<number | undefined> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(undefined));
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => resolve(typeof address === "object" ? address?.port : undefined));
    });
  });
}

const atHome = (path: string): string => path.replace(/^~(?=[\\/])/, homedir());

function loginOptions({ login, keyFile }: Way): string[] {
  // With many keys a server would refuse before it has asked for the password.
  if (login === "password") {
    return ["-o", "PreferredAuthentications=keyboard-interactive,password", "-o", "PubkeyAuthentication=no"];
  }
  if (keyFile === undefined) return [];
  return ["-i", atHome(keyFile), ...(login === "key" ? ["-o", "IdentitiesOnly=yes"] : [])];
}

/**
 * Runs a line in the login shell of the server. `ask`: variables that let `ssh` ask the user; without them it asks
 * nobody and fails if it would have to.
 */
export function connectSsh(program: string, way: Way, line: string, ask?: Vars): Connection {
  const { host, user, port, socks } = way;
  const config = ownConfig();
  const options = [
    ...(config ? ["-F", config] : []),
    ...["-T", "-o", `ConnectTimeout=${CONNECT_S}`, "-o", `BatchMode=${ask ? "no" : "yes"}`],
    ...["-o", `ServerAliveInterval=${ALIVE_S}`, "-o", "ServerAliveCountMax=4"],
    // The settings of the user may name a command for their own terminal; `ssh` refuses two of them.
    ...["-o", "RemoteCommand=none"],
    // Nothing of this computer is lent to the server.
    ...["-o", "ForwardAgent=no", "-o", "ForwardX11=no"],
    // The app reads what `ssh` says, also about the port.
    ...["-o", "LogLevel=INFO", "-o", "ExitOnForwardFailure=no", "-o", "ClearAllForwardings=no"],
    ...(socks === undefined ? [] : ["-D", `127.0.0.1:${socks}`]),
    ...loginOptions(way),
    ...(user === undefined ? [] : ["-l", user]),
    ...(port === undefined ? [] : ["-p", String(port)]),
  ];
  return spawn(program, [...options, "--", host, line], { env: cleanEnv(ask), windowsHide: true });
}

const PUTTY = "PuTTY-User-Key-File";

/** Why `ssh` could not use this key file; it would only say that the login was refused. */
export async function keyProblem(file: string): Promise<string | undefined> {
  const path = atHome(file);
  try {
    const opened = await open(path);
    try {
      const { buffer, bytesRead } = await opened.read(Buffer.alloc(PUTTY.length), 0, PUTTY.length, 0);
      return buffer.toString("latin1", 0, bytesRead) === PUTTY ? t().machines.puttyKey(file) : undefined;
    } finally {
      await opened.close();
    }
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? t().machines.noKeyFile(file) : undefined;
  }
}

/** The names of single servers in the settings of `ssh`, for suggestions. */
export async function configuredHosts(): Promise<string[]> {
  const text = await readFile(ownConfig() ?? join(homedir(), ".ssh", "config"), "utf8").catch(() => "");
  const names = [...text.matchAll(/^[ \t]*host(?:[ \t]*=[ \t]*|[ \t]+)(.+)$/gim)].flatMap(([, line = ""]) =>
    line.replace(/#.*/, "").trim().split(/\s+/),
  );
  return [...new Set(names.filter((name) => /^[\w][\w.-]*$/.test(name)))];
}
