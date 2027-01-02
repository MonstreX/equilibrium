import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const LINE = "-".repeat(80);

const textsIn = (folder: string, names: RegExp): string[] =>
  readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isFile() && names.test(entry.name))
    .map(({ name }) => readFileSync(join(folder, name), "utf8").trim());

/**
 * The licences of others that have to go along with every copy: the packages are partly built into the code of the window,
 * where their own files are not.
 */
export function noticesOf(packages: string[], root: string): string {
  const own = [
    ["Icons of files", ...textsIn(join(root, "resources", "licenses"), /\.txt$/)],
    ["Sounds", ...textsIn(join(root, "src", "renderer", "sounds"), /^README/)],
  ];
  const others = packages.map((folder) => {
    const { name, version, license } = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
    return [`${name} ${version} (${license})`, ...textsIn(folder, /^(licen[cs]e|copying|notice|third.party.notices)/i)];
  });
  const parts = [...own, ...others.sort(([one = ""], [two = ""]) => one.localeCompare(two))];
  return `${parts.map((texts) => texts.join("\n\n")).join(`\n\n${LINE}\n`)}\n`;
}
