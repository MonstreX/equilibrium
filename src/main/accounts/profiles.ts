import { randomUUID } from "node:crypto";
import { readdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { agentsWithAccounts, profileOf } from "@shared/agents";
import { t } from "@shared/texts";
import type { Account, EnvId, ProviderId } from "@shared/types";
import { linkFile, linkFoldersWith, makeFolder, realPath, removeFolder } from "../env/folders";
import { hostPath, joinEnv } from "../env/paths";
import { homeOf } from "../env/run";
import type { Store } from "../store";

/** Finds the profiles that already exist. */
async function findProfiles(env: EnvId, provider: ProviderId): Promise<{ name: string; dir: string | null }[]> {
  const { folder: main, login } = profileOf(provider);
  const home = await homeOf(env);
  const all = (await readdir(hostPath(env, home))).filter((name) => name === main || name.startsWith(`${main}-`));
  const logins = await Promise.all(all.map((name) => realPath(env, joinEnv(env, home, name, login))));
  return all
    .filter((_name, index) => logins[index] !== null)
    .map((name) =>
      name === main
        ? { name: t().accounts.main, dir: null }
        : { name: name.slice(main.length + 1), dir: joinEnv(env, home, name) },
    );
}

/** Adds the existing profiles that are not in the list yet. */
export async function discoverAccounts(store: Store, env: EnvId, providers = agentsWithAccounts()): Promise<Account[]> {
  const profiles = await Promise.all(
    providers.map(async (provider) =>
      (await findProfiles(env, provider)).map((profile): Account => ({ id: randomUUID(), provider, env, ...profile })),
    ),
  );
  const isKnown = ({ provider, dir }: Account) =>
    store.state.accounts.some((known) => known.provider === provider && known.env === env && known.dir === dir);
  const found = profiles.flat().filter((account) => !isKnown(account));
  if (found.length > 0) store.update((state) => state.accounts.push(...found));
  return found;
}

const searchName = (env: EnvId, provider: ProviderId) => `${provider} ${env}`;

/** From now on accounts are looked for only at a request of the user, so one that is taken off the list stays off. */
export function endSearch(store: Store, env: EnvId, provider: ProviderId): void {
  const name = searchName(env, provider);
  if (!store.state.searched.includes(name)) store.update((state) => state.searched.push(name));
}

/** The same without a request of the user, until there is an account: the user may log in only later. */
export async function discoverOnce(store: Store, env: EnvId, providers = agentsWithAccounts()): Promise<void> {
  const wanted = providers.filter((provider) => !store.state.searched.includes(searchName(env, provider)));
  if (wanted.length === 0) return;
  await discoverAccounts(store, env, wanted);
  for (const provider of wanted) {
    if (store.state.accounts.some((one) => one.env === env && one.provider === provider))
      endSearch(store, env, provider);
  }
}

interface NewProfile {
  provider: ProviderId;
  env: EnvId;
  main: string;
  dir: string;
}

/** The user's common rules and skills work in a new profile as in the main one. They may be links themselves. */
async function shareRules({ provider, env, main, dir: profile }: NewProfile, tell: (text: string) => void) {
  const { rules, folder: name, canInclude } = profileOf(provider);
  const common = await realPath(env, joinEnv(env, main, rules));
  if (common && !canInclude) {
    const own = joinEnv(env, profile, rules);
    const made = await linkFile(env, common, own);
    if (made === "copy") tell(t().accounts.rulesCopied(own, common));
  } else if (common) await writeFile(join(hostPath(env, profile), rules), `@~/${name}/${rules}\n`);
  const skills = await realPath(env, joinEnv(env, main, "skills"));
  if (skills === null) return;
  const own = joinEnv(env, profile, "skills");
  await makeFolder(env, own);
  await linkFoldersWith(env, "SKILL.md", skills, own);
}

/** Creates an empty profile; the user logs in with the agent itself. */
export async function createAccount(
  store: Store,
  { provider, env, name }: Pick<Account, "provider" | "env" | "name">,
  tell: (text: string) => void,
): Promise<Account> {
  const { folder: main } = profileOf(provider);
  const home = await homeOf(env);
  const slug =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "acc";
  let dir = joinEnv(env, home, `${main}-${slug}`);
  for (let number = 2; await realPath(env, dir); number++) dir = joinEnv(env, home, `${main}-${slug}-${number}`);
  await makeFolder(env, dir);
  try {
    await shareRules({ provider, env, main: joinEnv(env, home, main), dir }, tell);
  } catch (error) {
    // Half a profile would only be in the way of the next try.
    await removeFolder(env, dir).catch(() => undefined);
    throw error;
  }
  const account: Account = { id: randomUUID(), provider, env, name, dir };
  store.update((state) => state.accounts.push(account));
  return account;
}

/**
 * What the shell scripts put into the variable with the profile. Nothing stands for the default one, but Codex finds
 * its default folder without looking at the variables of Windows, so it is named if it exists. If a system of WSL does
 * not answer, its Codex looks for the folder itself.
 */
export async function profileFolder(env: EnvId, provider: ProviderId, dir: string | null): Promise<string> {
  const { folder, isAlwaysNamed } = profileOf(provider);
  if (dir !== null || !isAlwaysNamed) return dir ?? "";
  try {
    const main = joinEnv(env, await homeOf(env), folder);
    return (await stat(hostPath(env, main))).isDirectory() ? main : "";
  } catch {
    return "";
  }
}
