import { homedir } from "node:os";
import { join } from "node:path";
import type { Events } from "@shared/api";
import { t } from "@shared/texts";
import { type BrowserWindow, clipboard, dialog, ipcMain, net, shell } from "electron";
import {
  dispatch,
  type MachineMethod,
  type PageMethod,
  type Reply,
  type UpdateMethod,
  type WindowHandlers,
} from "./dispatch";
import { webUrl } from "./links";
import { loadPicture } from "./web-picture";

export const CALL_CHANNEL = "ade:call";
export const EVENT_CHANNEL = "ade:event";

export type Send = <K extends keyof Events>(event: K, payload: Events[K]) => void;

export function sender(window: () => BrowserWindow | undefined): Send {
  return (event, payload) => {
    const contents = window()?.webContents;
    if (contents && !contents.isDestroyed()) contents.send(EVENT_CHANNEL, event, payload);
  };
}

/** Accepts calls only from the main frame of the app's own window. The core checks what is passed on to it. */
export function connect(
  handlers: WindowHandlers,
  core: (method: string, args: unknown[]) => Promise<Reply>,
  window: () => BrowserWindow | undefined,
): void {
  ipcMain.handle(CALL_CHANNEL, (event, method: unknown, args: unknown) => {
    const contents = window()?.webContents;
    if (!contents || event.sender !== contents || event.senderFrame !== contents.mainFrame) {
      return { ok: false, error: t().app.notFromWindow };
    }
    if (typeof method === "string" && Array.isArray(args) && !Object.hasOwn(handlers, method))
      return core(method, args);
    return dispatch(handlers, method, args);
  });
}

export function windowHandlers(
  window: () => BrowserWindow | undefined,
  /** The path of a file of a project as Windows sees it; the core refuses places that must not be opened. */
  placeOnDisk: (projectId: string, path: string) => Promise<string>,
  readyToClose: () => void,
): Omit<
  WindowHandlers,
  PageMethod | UpdateMethod | Exclude<MachineMethod, "pickKeyFile"> | "setBadge" | "appFacts" | "openLogs"
> {
  const pick = async (kind: "openDirectory" | "openFile", defaultPath?: string) => {
    const parent = window();
    const options = { defaultPath, properties: [kind, ...(defaultPath ? ["showHiddenFiles" as const] : [])] };
    const result = await (parent ? dialog.showOpenDialog(parent, options) : dialog.showOpenDialog(options));
    return result.filePaths[0] ?? null;
  };
  return {
    pickFolder: () => pick("openDirectory"),
    pickKeyFile: () => pick("openFile", join(homedir(), ".ssh")),
    openLink: (link) => shell.openExternal(webUrl(link)),
    revealFile: async (projectId, path) => shell.showItemInFolder(await placeOnDisk(projectId, path)),
    clipboardImage: async () => {
      const item = (await clipboard.read()).find((entry) => entry.types.includes("image/png"));
      if (!item) return null;
      const png = await (await item.getType("image/png")).arrayBuffer();
      return { mediaType: "image/png", base64: Buffer.from(png).toString("base64") };
    },
    clipboardWrite: (text) => clipboard.writeText(text),
    clipboardRead: () => clipboard.readText(),
    webPicture: (url) => loadPicture(webUrl(url), (address, options) => net.fetch(address, options)),
    readyToClose,
  };
}
