import type { Bridge, Events } from "@shared/api";
import { contextBridge, type IpcRendererEvent, ipcRenderer, webUtils } from "electron";

// Same names as in src/main/ipc/connect.ts; the preload script may not import the main process.
const CALL_CHANNEL = "ade:call";
const EVENT_CHANNEL = "ade:event";

const isWindows = process.platform === "win32";

const bridge: Bridge = {
  invoke: async (method, ...args) => {
    const reply = await ipcRenderer.invoke(CALL_CHANNEL, method, args);
    if (!reply.ok) throw new Error(reply.error);
    return reply.value;
  },
  on: (event, listener) => {
    const receive = (_: IpcRendererEvent, name: keyof Events, payload: Events[typeof event]) => {
      if (name === event) listener(payload);
    };
    ipcRenderer.on(EVENT_CHANNEL, receive);
    return () => ipcRenderer.off(EVENT_CHANNEL, receive);
  },
  pathOf: (file) => webUtils.getPathForFile(file),
  host: isWindows ? "win" : "linux",
  windowsBuild: isWindows ? Number(process.getSystemVersion().split(".")[2]) || 0 : 0,
};

contextBridge.exposeInMainWorld("ade", bridge);
