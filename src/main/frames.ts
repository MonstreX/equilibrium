import type { Events } from "@shared/api";
import { FRAME_SCHEME, isFrameUrl } from "@shared/frame";
import { protocol, type Session, type WebContents, type WebPreferences } from "electron";
import { EVENT_CHANNEL } from "./ipc/connect";

/**
 * The closed frame in which pages of agents run (ADR-0019). Each layer stands for itself: the frame is sandboxed by the
 * window, its policy allows no address, the session lets no page of the window out, and the preload script takes WebRTC
 * away, which no policy covers, and keeps the page from frames where it would not run itself. Nor has the session a way out.
 */

/** Same names as in the preload script. */
const CLICK_CHANNEL = "ade:page-click";
const DRAWN_CHANNEL = "ade:page-drawn";

/**
 * The frame gets the page by one message of the window and writes it into itself; its policy stays. Other pages can send
 * messages here, too, and must not get their text into this one.
 */
const HOST = `<!doctype html><script>
addEventListener("message", function take({ source, data }) {
  if (source !== parent) return;
  removeEventListener("message", take);
  document.open(); document.write(data); document.close();
});
</script>`;

const POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "font-src data:",
  "media-src data: blob:",
  "base-uri 'none'",
  "form-action 'none'",
  // Lets the preload script refuse addresses with a script in them: a frame with one would run without the preload script.
  "require-trusted-types-for 'script'",
  "trusted-types *",
].join("; ");

const MOST_HEIGHT = 100_000;

/** What the window itself is made of. */
const OWN = new RegExp(`^(?:file|data|blob|devtools|chrome-extension|${FRAME_SCHEME}):`);

/** Nothing listens there. What is left of WebRTC goes only through a proxy, see `guardFrames`. */
const NOWHERE = "http://127.0.0.1:9";

/** From there Chromium takes the words for the spelling in the text fields, in Linux at the first start. */
const SPELLING = "*.gvt1.com";

/** Has to be called before Electron is ready. */
export function registerFrames(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: FRAME_SCHEME, privileges: { standard: true, secure: true } }]);
}

/** `devServer`: where the window is loaded from while it is being developed. What the app itself loads goes by `ownFetch`. */
export async function serveFrames(windows: Session, devServer?: string): Promise<void> {
  const { protocol: own, webRequest } = windows;
  own.handle(FRAME_SCHEME, () => {
    const headers = { "content-type": "text/html; charset=utf-8", "content-security-policy": POLICY };
    return new Response(HOST, { headers });
  });
  const isOwn = (url: string) => OWN.test(url) || (devServer !== undefined && isFrom(devServer, url));
  // What the app itself loads belongs to no page.
  webRequest.onBeforeRequest(({ url, webContentsId }, answer) =>
    answer({ cancel: webContentsId !== undefined && !isOwn(url) }),
  );
  const around = ["<-loopback>", SPELLING, ...(devServer ? [new URL(devServer).host] : [])];
  await windows.setProxy({ proxyRules: NOWHERE, proxyBypassRules: around.join(";") });
}

/** Also the line by which the server tells of changes. */
function isFrom(server: string, url: string): boolean {
  return URL.canParse(url) && new URL(url).host === new URL(server).host;
}

/** For the window with such frames. */
export const FRAME_PREFERENCES: WebPreferences = {
  // The preload script also runs in the frames and takes away what the policy does not cover.
  nodeIntegrationInSubFrames: true,
  // A page could tell something by the names it asks the DNS for.
  additionalArguments: ["--blink-settings=dnsPrefetchingEnabled=false"],
};

export function guardFrames(contents: WebContents): void {
  contents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
  contents.on("will-frame-navigate", (event) => {
    if (!event.isMainFrame && !isFrameUrl(event.url)) event.preventDefault();
  });
  // The window hears nothing of what happens inside of a frame, and the word of a page for it would be worth nothing.
  contents.ipc.on(CLICK_CHANNEL, () => contents.send(EVENT_CHANNEL, "pageClicked" satisfies keyof Events, null));
  // Only a number, and only for the frame it comes from: the page has a say in it.
  contents.ipc.on(DRAWN_CHANNEL, ({ senderFrame }, height: unknown) => {
    const url = senderFrame?.url ?? "";
    if (!isFrameUrl(url) || typeof height !== "number" || !(height >= 0 && height <= MOST_HEIGHT)) return;
    const drawn: Events["pageDrawn"] = { url, height };
    contents.send(EVENT_CHANNEL, "pageDrawn" satisfies keyof Events, drawn);
  });
}
