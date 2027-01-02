import type { Bridge, Events } from "@shared/api";
import { contextBridge, type IpcRendererEvent, ipcRenderer, webUtils } from "electron";

// Same names as in src/main/ipc/connect.ts; the preload script may not import the main process.
const CALL_CHANNEL = "ade:call";
const EVENT_CHANNEL = "ade:event";
/** As in src/main/frames.ts. */
const CLICK_CHANNEL = "ade:page-click";
const DRAWN_CHANNEL = "ade:page-drawn";
/** A page that goes on changing its height is not followed for ever. */
const MOST_HEIGHTS = 200;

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

/**
 * Runs inside of a page of an agent before its first script, see ADR-0019: no policy of a page covers WebRTC, and none
 * keeps it from taking the keys while the user writes elsewhere. Nothing outside of this function can be used in it.
 */
function closeOff(): void {
  for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection"]) Reflect.deleteProperty(globalThis, name);
  // The page cannot have a second one of this name. Everything else goes as it would without the policy.
  const asIs = (text: string) => text;
  const noAddress = (script: string, _kind: string, place: string) => (place.startsWith("Location") ? null : script);
  const { trustedTypes } = globalThis as unknown as {
    trustedTypes: { createPolicy(name: string, rules: object): void };
  };
  trustedTypes.createPolicy("default", { createHTML: asIs, createScriptURL: asIs, createScript: noAddress });
  globalThis.focus = () => undefined;
  // The user has clicked into the page.
  const isUsed = () => navigator.userActivation.hasBeenActive;
  for (const { prototype } of [HTMLElement, SVGElement, MathMLElement]) {
    const own = prototype.focus;
    prototype.focus = function (this: HTMLElement | SVGElement | MathMLElement, options?: FocusOptions) {
      if (isUsed()) own.call(this, options);
    };
  }
  // A dialog gives itself the focus. This way it is only seen.
  const dialogs = HTMLDialogElement.prototype;
  for (const name of ["show", "showModal"] as const) {
    const own = dialogs[name];
    dialogs[name] = function (this: HTMLDialogElement) {
      if (isUsed()) own.call(this);
      else this.open = true;
    };
  }
  const ownPopover = HTMLElement.prototype.showPopover;
  HTMLElement.prototype.showPopover = function (this: HTMLElement, ...options: []) {
    const eager = isUsed() ? [] : [this, ...this.querySelectorAll("[autofocus]")];
    for (const one of eager) one.removeAttribute("autofocus");
    ownPopover.apply(this, options);
  };
}

/**
 * Tells that the user has clicked into the page, which cannot say so itself: it has no part in this. And how high the page
 * is, when it calls for that; `undrawn` is the word of a diagram with a mistake.
 */
function tellClicks(): void {
  let heights = 0;
  const tellHeight = (height: number) => {
    if (heights++ < MOST_HEIGHTS) ipcRenderer.send(DRAWN_CHANNEL, height);
  };
  const measure = () => tellHeight(Math.ceil(document.documentElement.getBoundingClientRect().height));
  const tell = ({ isTrusted }: PointerEvent) => {
    if (isTrusted) ipcRenderer.send(CLICK_CHANNEL);
  };
  const listen = () => {
    window.addEventListener("pointerdown", tell, true);
    window.addEventListener("drawn", measure);
    window.addEventListener("undrawn", () => tellHeight(0));
  };
  listen();
  // Writing the page into the frame takes all listeners away.
  window.addEventListener("message", () => void setTimeout(listen), true);
}

// The closed frames in the window get nothing of the app.
if (process.isMainFrame) contextBridge.exposeInMainWorld("ade", bridge);
else {
  contextBridge.executeInMainWorld({ func: closeOff });
  tellClicks();
}
