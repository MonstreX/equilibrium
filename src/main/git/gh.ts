import type { GitPullWay } from "@shared/pull-request";
import { t } from "@shared/texts";
import type { EnvId } from "@shared/types";
import { z } from "zod";
import type { RunResult } from "../env/exec";
import { runAgent } from "../env/run";

/** The program of GitHub. It has a login of its own, which the app neither sees nor changes. */

const READ_MS = 30_000;
const CREATE_MS = 90_000;
/** Nobody would see a question of it. */
const QUIET = { GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", NO_COLOR: "1" };

/** Where a repository is: `github.com` and `owner/name`. */
export interface Repo {
  host: string;
  name: string;
}

/** Reads the address of a server; nothing for a folder. */
export function repoOf(url: string): Repo | undefined {
  const [, host, path] =
    url.match(/^(?:https?|ssh|git):\/\/(?:[^@/]*@)?([^:/]+)(?::\d+)?\/(.+)$/i) ??
    // `git@github.com:owner/name`, but not a drive of Windows.
    url.match(/^(?:[^@/\\:]+@)?([^:/\\]{2,}):(?!\/\/)([^\\]+)$/) ??
    [];
  const name = path?.replace(/^\/+|\/+$/g, "").replace(/\.git$/, "");
  if (!name) return undefined;
  const known = host.toLowerCase();
  return { host: /^(www|ssh)\.github\.com$/.test(known) ? "github.com" : known, name };
}

/** Without a folder: Windows would look for the program in it first, and it is that of a project. */
const gh = (env: EnvId, args: string[], input: string, timeout: number): Promise<RunResult> =>
  runAgent({ env, command: "gh", args, vars: QUIET }, input, timeout);

const at = ({ host, name }: Repo) => `--repo=${host}/${name}`;
const isHere = ({ name }: Repo) => /^[\w.-]+\/[\w.-]+$/.test(name);

const pulls = z.array(
  z.object({ number: z.number(), title: z.string(), url: z.url(), isCrossRepository: z.boolean().optional() }),
);

function whyNot({ stderr, stdout }: RunResult): string {
  if (/ENOENT|not found|No such file/i.test(stderr) && !/HTTP|GraphQL/.test(stderr)) return t().git.ghMissing;
  if (/gh auth login|GH_TOKEN|HTTP 401/.test(stderr)) return t().git.ghLogin;
  return t().git.ghFailed((stderr || stdout).trim().slice(0, 500));
}

/** Whether `gh` can make the pull request, and the one the branch has already. */
export async function pullWay(env: EnvId, repo: Repo | undefined, branch: string): Promise<GitPullWay> {
  if (!repo || !isHere(repo)) return { kind: "server" };
  const fields = "--json=number,title,url,isCrossRepository";
  const list = ["pr", "list", at(repo), `--head=${branch}`, "--state=open", fields];
  const result = await gh(env, list, "", READ_MS);
  if (result.code !== 0) {
    return repo.host === "github.com" ? { kind: "page", why: whyNot(result) } : { kind: "server" };
  }
  // A copy of the repository may have a branch of the same name.
  const open = pulls.parse(JSON.parse(result.stdout || "[]")).find((one) => !one.isCrossRepository);
  return { kind: "gh", ...(open && { open: { number: open.number, title: open.title, url: open.url } }) };
}

export interface NewPull {
  repo: Repo;
  branch: string;
  base: string;
  title: string;
  text: string;
  isDraft: boolean;
}

/** Makes the pull request and gives its address. The branch has to be on the server. */
export async function createPull(env: EnvId, wanted: NewPull): Promise<string> {
  const { repo, branch, base, title, text, isDraft } = wanted;
  const names = [at(repo), `--base=${base}`, `--head=${branch}`, `--title=${title}`];
  const create = ["pr", "create", ...names, "--body-file=-", ...(isDraft ? ["--draft"] : [])];
  const result = await gh(env, create, text, CREATE_MS);
  const url = result.stdout.match(/^https:\/\/\S+$/m)?.[0];
  if (result.code !== 0 || !url || new URL(url).host !== repo.host)
    throw new Error((result.stderr || result.stdout).trim() || t().git.failed);
  return url;
}

/** Longer addresses are refused. */
const LONGEST = 8000;
const escaped = (branch: string) => branch.split("/").map(encodeURIComponent).join("/");

/** The page of GitHub with the fields filled in. */
export function pullPage({ repo, branch, base, title, text }: Omit<NewPull, "isDraft">): {
  url: string;
  hasText: boolean;
} {
  const page = `https://${repo.host}/${repo.name}/compare/${escaped(base)}...${escaped(branch)}?quick_pull=1`;
  const named = `${page}&title=${encodeURIComponent(title)}`;
  const whole = `${named}&body=${encodeURIComponent(text)}`;
  return whole.length <= LONGEST ? { url: whole, hasText: true } : { url: named, hasText: false };
}
