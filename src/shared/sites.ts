import { t } from "./texts";

/** The user's own computer, where the agent may do what it wants. */
function isLocalHost(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname === "[::1]" ||
    /^127\.\d+\.\d+\.\d+$/.test(hostname)
  );
}

export function isLocal(url: string): boolean {
  return URL.canParse(url) && isLocalHost(new URL(url).hostname);
}

/** Address typed by the user or named by an agent. Only web pages: other schemes reach files and programs. */
export function pageUrl(address: string): string {
  const text = address.trim();
  const refused = new Error(t().browser.notAddress(text.slice(0, 200)));
  if (/^https?:\/\//i.test(text)) {
    if (!URL.canParse(text)) throw refused;
    return new URL(text).href;
  }
  // `localhost:3000` has a port, `mailto:somebody` has a scheme.
  if (!/^(\[[\da-f:]+\]|[^\s/:?#@\\]+)(:\d+)?([/?#]|$)/i.test(text) || !URL.canParse(`http://${text}`)) throw refused;
  const url = new URL(`http://${text}`);
  const plain = isLocalHost(url.hostname) || /^[\d.]+$|^\[/.test(url.hostname);
  return plain ? url.href : `https://${text}`;
}

/** What a permission is given for; `null` needs none: an empty page or the user's own computer. */
export function siteOf(url: string): string | null {
  if (url === "" || url === "about:blank") return null;
  if (!URL.canParse(url)) return url;
  const { protocol, hostname, host } = new URL(url);
  if (protocol !== "http:" && protocol !== "https:") return protocol;
  return isLocalHost(hostname) ? null : host;
}

/** An address to be told to others: without a password and a place in the page, and its question may be a secret, too. */
export function plainAddress(address: string): string {
  if (!URL.canParse(address)) return "";
  const url = new URL(address);
  // Such an address may hold the whole document.
  if (!/^(https?|file):$/.test(url.protocol)) return url.protocol;
  url.username = "";
  url.password = "";
  url.hash = "";
  if (!isLocalHost(url.hostname)) url.search = "";
  return url.href;
}

/** An address of the web, unlike `about:srcdoc`, `blob:` or `data:`, which do not say whose they are. */
export const isWeb = (url: string): boolean => /^https?:/i.test(url);

/**
 * The page behind an address of the user's own computer, `undefined` for any other link. Servers also print the address
 * that means all networks of the computer, and a browser cannot open that one.
 */
export function localPage(link: string): string | undefined {
  if (!URL.canParse(link)) return undefined;
  const url = new URL(link);
  if (url.hostname === "0.0.0.0" || url.hostname === "[::]") url.hostname = "localhost";
  return isWeb(url.href) && isLocalHost(url.hostname) ? url.href : undefined;
}
