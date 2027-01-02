import type { GitPullSent, GitPullWanted, GitPullWay, GitToPull } from "@shared/pull-request";
import { t } from "@shared/texts";
import { create } from "zustand";
import { bridge, send, showError, showNotice } from "../state";
import { during } from "./git-work";

/** What a pull request would have and the user has still to agree to, by project. */
export const usePullAsked = create<Record<string, GitToPull | undefined>>(() => ({}));

export const closePull = (projectId: string): void => usePullAsked.setState({ [projectId]: undefined });

/** Opens the window, or reads anew what is in it. */
export const askPull = (projectId: string, base?: string): Promise<void> =>
  (base ? bridge.invoke("gitToPull", projectId, base) : bridge.invoke("gitToPull", projectId)).then(
    (what) => usePullAsked.setState({ [projectId]: what }),
    showError,
  );

/** What the user or an agent has written. It stays when the window is closed without a pull request. */
interface PullWords {
  title?: string;
  text?: string;
  isDraft?: boolean;
}
export const usePullWords = create<Record<string, PullWords | undefined>>(() => ({}));
export const changeWords = (key: string, words: PullWords): void =>
  usePullWords.setState((all) => ({ [key]: { ...all[key], ...words } }));

/** Why each of the three cannot be done now; nothing where it can. */
export interface PullReasons {
  push?: string;
  request?: string;
  both?: string;
}

/** `way` is missing as long as the server has not answered. With `isPart` only what the server has is shown. */
export function whyNot(what: GitToPull, way: GitPullWay | undefined, title: string, isPart = false): PullReasons {
  const words = t().gitPanel;
  const nothing = isPart ? words.pullWholeFirst : words.nothingToPush;
  const push = what.sent && what.unsent === 0 ? nothing : undefined;
  const needsTitle = way?.kind !== "server" && !title.trim() ? words.pullNeedsTitle : undefined;
  const none = what.total === 0 ? words.pullNone : undefined;
  const request = (way ? undefined : words.pullAsking) ?? (way?.open && words.pullExists) ?? none ?? needsTitle;
  const alone = way?.kind === "server" ? words.pullNeedsAddress : undefined;
  return { push, both: request ?? push, request: request ?? (what.sent ? alone : words.pullNeedsPush) };
}

/** Goes on in the page of the server. */
async function openPage({ url, hasText }: Extract<GitPullSent, { kind: "page" }>, text: string): Promise<void> {
  const words = t().gitPanel;
  const isLeft = !hasText && text !== "";
  if (isLeft) await bridge.invoke("clipboardWrite", text);
  send("openLink", url);
  showNotice(isLeft ? words.pullCopied : words.pullPage);
}

/** Sends what was shown, and closes the window when all is done. Gives the address of a new pull request, or `moved`. */
export async function sendPull(projectId: string, wanted: GitPullWanted): Promise<GitPullSent | undefined> {
  let end: GitPullSent | undefined;
  await during(projectId, "push", async () => {
    end = await bridge.invoke("gitSendPull", projectId, wanted);
    if (end.kind === "pushed") showNotice(t().gitPanel.pushed(`${wanted.shown.remote}/${wanted.shown.branch}`));
    if (end.kind === "page") await openPage(end, wanted.text);
  });
  return end;
}
