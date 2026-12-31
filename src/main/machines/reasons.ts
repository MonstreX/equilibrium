import { t } from "@shared/texts";

/** What `ssh` and the server say, in words that tell what to do. The own words of `ssh` stay below them. */

type Reasons = ReturnType<typeof t>["machines"]["reasons"];
type Rule = [said: RegExp, reason: (reasons: Reasons, host: string, said: string) => string];

/**
 * The name under which `ssh` has kept the key: the real one for a name from the settings, and with the port if that is
 * another one. The user puts it into a command, so it may hold nothing that a shell would run.
 */
const keptAs = (said: string): string | undefined =>
  /Host key for (\[?[\w.:-]+(?:\]:\d+)?) has changed/.exec(said)?.[1];

/** The first one that fits counts: `ssh` says several things after each other. */
const OF_SSH: Rule[] = [
  [/REMOTE HOST IDENTIFICATION HAS CHANGED/, ({ changedKey }, host, said) => changedKey(host, keptAs(said) ?? host)],
  [/Host key verification failed/, ({ unknownKey }, host) => unknownKey(host)],
  [/UNPROTECTED PRIVATE KEY FILE|bad permissions/i, ({ openKey }) => openKey],
  [/Load key .*(?:invalid format|error in libcrypto|unsupported)/i, ({ wrongKey }) => wrongKey],
  [/Too many authentication failures/, ({ tooMany }, host) => tooMany(host)],
  [/Permission denied \(publickey\)/, ({ onlyKeys }, host) => onlyKeys(host)],
  [/Permission denied \(/, ({ refused }, host) => refused(host)],
  [/Could not resolve hostname/, ({ unknownName }, host) => unknownName(host)],
  [/Connection refused/, ({ closed }, host) => closed(host)],
  [/timed out|No route to host|Network is unreachable|Host is down/i, ({ silent }, host) => silent(host)],
  [/Bad configuration option|terminating, \d+ bad|Bad owner or permissions on .*config/i, ({ settings }) => settings],
];

const OF_SETUP: Rule[] = [
  // `tar` says the second one when it could write a part of a file.
  [/No space left on device|Wrote only \d+ of \d+ bytes|Disk quota exceeded/i, ({ noRoom }) => noRoom],
  [/Read-only file system|(?:mkdir|mktemp|tar|cannot create).*Permission denied/i, ({ noRight }) => noRight],
];

/** `ssh` writes the letters of the system in another language as numbers, which nobody can read. */
const UNREADABLE = /:?[ \t]*(?:\\[23][0-7]{2}){2}.*$/gm;

function explained(rules: Rule[], said: string, host: string): string {
  const [, reason] = rules.find(([words]) => words.test(said)) ?? [];
  return reason ? `${reason(t().machines.reasons, host, said)}\n${said}` : said;
}

/** Why `ssh` could not connect. */
export const whyNot = (said: string, host: string): string => explained(OF_SSH, said.replace(UNREADABLE, ""), host);

/** The code of a shell for a file it may not run. */
export const NOT_RUN = 126;

/** Why the server could not be set up. */
export function whyNoSetup(said: string, code: number): string {
  const { reasons } = t().machines;
  return code === NOT_RUN ? `${reasons.noExec}\n${said}`.trim() : explained(OF_SETUP, said, "");
}
