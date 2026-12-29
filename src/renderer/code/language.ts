/** Extensions and names that differ from the names the highlighter knows; the others are the same. */
const LANGUAGES: Record<string, string> = {
  h: "c",
  hpp: "cpp",
  cc: "cpp",
  cxx: "cpp",
  mts: "ts",
  cts: "ts",
  htm: "html",
  svg: "xml",
  xaml: "xml",
  csproj: "xml",
  conf: "ini",
  env: "dotenv",
  gitignore: "ini",
  editorconfig: "ini",
  psm1: "ps1",
  cmd: "bat",
  pl: "perl",
  ex: "elixir",
  exs: "elixir",
  dockerfile: "docker",
  makefile: "make",
  blade: "blade",
};

const COMMENTS: [marks: [open: string, close: string], languages: string][] = [
  [
    ["//", ""],
    "js jsx mjs cjs ts tsx json jsonc json5 c cpp cs java go rs swift kt kts scala dart php scss less groovy gradle proto sol zig",
  ],
  [["#", ""], "sh bash zsh fish py rb yaml yml toml dotenv docker make perl elixir r ps1 properties nix graphql tf"],
  [["--", ""], "sql lua hs elm"],
  [[";", ""], "ini"],
  [["REM", ""], "bat"],
  [["/*", "*/"], "css"],
  [["<!--", "-->"], "html xml vue svelte md markdown"],
  [["{{--", "--}}"], "blade"],
];

/** Files that only borrow the colours of `ini`. */
const LIKE_PROPERTIES = /\.(conf|gitignore|editorconfig)$/i;

/** The language whose comments a file has, see `commentOf`. */
export const commentLanguageOf = (path: string): string | undefined =>
  LIKE_PROPERTIES.test(path) ? "properties" : languageOf(path);

/** What makes a comment of a row, or nothing for a language that has none. */
export const commentOf = (language: string | undefined): [open: string, close: string] | undefined =>
  COMMENTS.find(([, languages]) => language && languages.split(" ").includes(language))?.[0];

/** Language of a file by its name. An unknown one is shown without colours. */
export function languageOf(path: string): string | undefined {
  const name = path.toLowerCase().split(/[\\/]/).at(-1) ?? "";
  if (name.endsWith(".blade.php")) return "blade";
  const kind = name.split(".").at(-1);
  if (!kind) return undefined;
  return Object.hasOwn(LANGUAGES, kind) ? LANGUAGES[kind] : kind;
}
