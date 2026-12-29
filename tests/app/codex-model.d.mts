import type { Server } from "node:http";

/** The model answers on a free port of this computer. */
export function startModel(): Promise<Server>;

/** Text of `config.toml` for a profile that uses the model on `port` and trusts `folders`. */
export function codexConfig(port: number | string, folders: string[]): string;
