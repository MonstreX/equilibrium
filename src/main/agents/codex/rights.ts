import { SHOW_SERVER } from "@shared/pictures";
import { SERVER_NAME } from "../../browser/tools";
import type { Params } from "../rpc";
import type { CodexTurn } from "./reader";

/** They come from the options of the program. */
const OWN_SERVERS = [SERVER_NAME, SHOW_SERVER];

export type Request = <T>(method: string, params: Params) => Promise<T>;

/** Settings of a turn; they stay for the turns after it. */
export interface Rights {
  approvalPolicy: unknown;
  sandboxPolicy?: unknown;
  /** Name of a permission profile, instead of `sandboxPolicy`: that one cannot tell all of it. */
  permissions?: string;
}

const workspace = {
  ...{ type: "workspaceWrite", writableRoots: [], networkAccess: false },
  ...{ excludeTmpdirEnvVar: false, excludeSlashTmp: false },
};

export const RIGHTS: Record<string, Rights> = {
  readOnly: { approvalPolicy: "on-request", sandboxPolicy: { type: "readOnly", networkAccess: false } },
  workspaceWrite: { approvalPolicy: "on-request", sandboxPolicy: workspace },
  bypassPermissions: { approvalPolicy: "never", sandboxPolicy: { type: "dangerFullAccess" } },
};

const SANDBOX_MODES: Record<string, string> = {
  readOnly: "readOnly",
  workspaceWrite: "workspaceWrite",
  dangerFullAccess: "bypassPermissions",
};

interface Sandbox {
  type: string;
  networkAccess?: boolean;
  writableRoots?: string[];
}

export interface Opened {
  thread: { id: string; turns?: CodexTurn[] };
  model: string;
  reasoningEffort: string | null;
  approvalPolicy: unknown;
  sandbox: Sandbox;
  /** Codex names its own profiles with a colon, like `:workspace`; the sandbox tells all about those. */
  activePermissionProfile?: { id: string } | null;
}

/** The mode of the app that allows the same, if there is one. */
export function modeOf({ approvalPolicy, sandbox, activePermissionProfile: named }: Opened): string | undefined {
  const mode = SANDBOX_MODES[sandbox.type];
  const isOwn = named && !named.id.startsWith(":");
  const more = sandbox.type !== "dangerFullAccess" && (sandbox.networkAccess || sandbox.writableRoots?.length);
  return mode && !isOwn && !more && RIGHTS[mode].approvalPolicy === approvalPolicy ? mode : undefined;
}

export const rightsOf = ({ approvalPolicy, sandbox, activePermissionProfile: named }: Opened): Rights => ({
  approvalPolicy,
  ...(named ? { permissions: named.id } : { sandboxPolicy: sandbox }),
});

/**
 * Settings for a second conversation beside the first one: the MCP servers would run twice. Those of the app come
 * from the options of the program, and there a new entry takes the place of the whole old one: without a command Codex
 * would refuse to work.
 */
export async function withoutServers(request: Request, cwd: string): Promise<{ mcp_servers: Params }> {
  const { config } = await request<{ config: { mcp_servers?: Params } }>("config/read", { cwd });
  const off = Object.keys(config.mcp_servers ?? {}).map((name) => [
    name,
    { ...(OWN_SERVERS.includes(name) ? { command: "none" } : {}), enabled: false },
  ]);
  return { mcp_servers: Object.fromEntries(off) };
}

/**
 * What the settings allow in this folder. A conversation that goes on has the rights of its last turn, maybe all of
 * them, so a new one is asked that leaves no trace.
 */
export async function readRights(request: Request, cwd: string): Promise<Opened> {
  const config = await withoutServers(request, cwd);
  const fresh = await request<Opened>("thread/start", { cwd, ephemeral: true, config });
  // It ends with the process anyway.
  request("thread/unsubscribe", { threadId: fresh.thread.id }).catch(() => undefined);
  return fresh;
}
