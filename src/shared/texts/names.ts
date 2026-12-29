import { aboutAgent, type ProviderId } from "../agents";
import type { Account, AppState, Tab } from "../types";
import { inEveryLanguage, type Texts, t } from "./index";

type Pick = (texts: Texts) => string;

/** Of the agents whose modes the app knows; the others tell the names themselves. */
export const namesOfModes = (id: ProviderId): Record<string, string> =>
  (t().modes as Partial<Record<ProviderId, Record<string, string>>>)[id] ?? {};

const chatName =
  (agent: string): Pick =>
  (texts) =>
    texts.agents.chatWith(agent);

/** What stands behind the name, if the title is this name in any language: nothing, or the number of a second one. */
function restOf(title: string, pick: Pick): string | undefined {
  const name = inEveryLanguage(pick).find((one) => title.startsWith(one) && /^( \d+)?$/.test(title.slice(one.length)));
  return name === undefined ? undefined : title.slice(name.length);
}

const mainName: Pick = (texts) => texts.accounts.main;

/** Whether a chat still has the name it got when it was opened. */
export const isChatName = (title: string, agent: string): boolean => restOf(title, chatName(agent)) !== undefined;

/** The names the app itself may give to such a tab. */
function namesOf(tab: Tab): Pick[] {
  if (tab.kind === "diff") {
    const { commit, file } = tab;
    if (commit) return [(texts) => texts.git.commit(commit.slice(0, 8))];
    // The changes of one file have the name of the file.
    return file ? [] : [(texts) => texts.git.changes];
  }
  if (tab.kind === "browser") return [(texts) => texts.browser.name];
  // A chat keeps its name when it goes on in a terminal.
  const provider = tab.kind === "chat" ? tab.provider : tab.kind === "terminal" && tab.agent?.provider;
  return provider ? [chatName(aboutAgent(provider).name), (texts) => texts.agents.untitled] : [];
}

/** The title in the language now, if it is one of these names in any language. */
function translated(title: string, names: Pick[]): string | undefined {
  for (const pick of names) {
    const rest = restOf(title, pick);
    if (rest !== undefined) return pick(t()) + rest;
  }
  return undefined;
}

/** The account may have another name by now, or be gone: the title says which one it had. */
function translatedLogin(title: string, account: Account | undefined): string | undefined {
  for (const [before, after] of inEveryLanguage((texts) => texts.accounts.login("\n")).map((text) =>
    text.split("\n"),
  )) {
    if (!title.startsWith(before) || !title.endsWith(after)) continue;
    const name = title.slice(before.length, title.length - after.length);
    const fromUser = account?.dir !== null || (account.renamed && account.name === name);
    return t().accounts.login((!fromUser && translated(name, [mainName])) || name);
  }
  return undefined;
}

/** Names the app has given follow the language; those of the user, of files and of conversations stay. */
export function translateNames({ accounts, tabs }: AppState): void {
  for (const account of accounts) {
    if (account.dir === null && !account.renamed && restOf(account.name, mainName) === "") account.name = mainName(t());
  }
  for (const tab of tabs) {
    if (tab.renamed || tab.titled) continue;
    const isLogin = tab.kind === "terminal" && tab.login;
    const account = isLogin && accounts.find(({ id }) => id === tab.accountId);
    tab.title =
      (isLogin ? translatedLogin(tab.title, account || undefined) : translated(tab.title, namesOf(tab))) ?? tab.title;
  }
}
