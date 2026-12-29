/** Since the change of the time to 64 bits some libraries of Debian and Ubuntu have another name. */
const either = (name: string) => `${name}t64 | ${name}`;

const NEEDS = [
  either("libasound2"),
  either("libatk-bridge2.0-0"),
  either("libatspi2.0-0"),
  either("libcups2"),
  "libdrm2",
  "libgbm1",
  either("libgtk-3-0"),
  "libnotify4",
  "libnss3",
  "libxkbcommon0",
  "xdg-utils",
];

interface About {
  name: string;
  version: string;
  description: string;
  homepage: string;
  author: string;
}

/** What the package manager of Debian and Ubuntu knows of the app. */
export function controlOf({ name, version, description, homepage, author }: About, kilobytes: number): string {
  return [
    `Package: ${name}`,
    `Version: ${version}`,
    "Architecture: amd64",
    `Maintainer: ${author}`,
    `Installed-Size: ${kilobytes}`,
    `Depends: ${NEEDS.join(", ")}`,
    // By `pkexec` the app installs its next version.
    "Recommends: git, pkexec",
    "Section: devel",
    "Priority: optional",
    `Homepage: ${homepage}`,
    `Description: ${description}`,
    "",
  ].join("\n");
}
