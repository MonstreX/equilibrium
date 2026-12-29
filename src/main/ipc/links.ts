import { t } from "@shared/texts";
/** Only web pages: any other scheme could start a program on the computer. */
export function webUrl(link: string): string {
  const url = URL.canParse(link) ? new URL(link) : null;
  if (url?.protocol !== "http:" && url?.protocol !== "https:") throw new Error(t().disk.linkRefused(link));
  return url.href;
}
