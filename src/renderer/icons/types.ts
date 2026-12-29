/** What a file or a folder is shown as. */
export interface FileType {
  /** Name of an icon in `resources/icons/jetbrains`, or letters and a colour for one drawn in the same way: `GO#00acd7`. */
  jetbrains: string;
  /** Name of an icon in `resources/icons/material`. */
  material: string;
}

/** Icons of both sets, then the extensions and the whole names they are for. */
const TYPES: [jetbrains: string, material: string, extensions: string, names?: string][] = [
  // Languages
  ["typeScript", "typescript", "ts mts cts"],
  ["typeScript", "typescript-def", "d.ts d.mts d.cts"],
  ["typeScript", "react_ts", "tsx"],
  ["javaScript", "javascript", "js mjs cjs"],
  ["javaScript", "react", "jsx"],
  ["html", "html", "html htm xhtml"],
  ["css", "css", "css"],
  ["css", "sass", "scss sass"],
  ["css", "less", "less"],
  ["V#41b883", "vue", "vue"],
  ["S#e0451f", "svelte", "svelte"],
  ["PHP#6c74b0", "php", "php phtml phar"],
  ["PHP#d8452f", "laravel", "blade.php", "artisan"],
  ["PY#3a75a8", "python", "py pyi pyw"],
  ["PY#3a75a8", "python-misc", "", "requirements.txt pyproject.toml pipfile setup.cfg"],
  ["IPY#d9731a", "jupyter", "ipynb"],
  ["RB#c23a32", "ruby", "rb erb rake", "rakefile"],
  ["RB#c23a32", "gemfile", "", "gemfile gemfile.lock"],
  ["GO#0a86a8", "go", "go"],
  ["GO#0a86a8", "go-mod", "", "go.mod go.sum go.work"],
  ["RS#a8562c", "rust", "rs", "cargo.toml cargo.lock"],
  ["java", "java", "java"],
  ["java", "jar", "jar war"],
  ["javaClass", "javaclass", "class"],
  ["KT#8052d6", "kotlin", "kt kts"],
  ["groovy", "groovy", "groovy"],
  ["gradle", "gradle", "gradle gradle.kts", "gradlew gradlew.bat"],
  ["C#3a6fb0", "c", "c"],
  ["C++#3a6fb0", "cpp", "cpp cc cxx hpp hh hxx"],
  ["H#7a4fb5", "h", "h"],
  ["C##2f8a3c", "csharp", "cs csx"],
  ["SLN#7a4fb5", "visualstudio", "sln slnx csproj vbproj fsproj vcxproj props targets"],
  ["SW#d9572b", "swift", "swift"],
  ["D#1a7fa8", "dart", "dart"],
  ["LUA#3c4fb0", "lua", "lua"],
  ["perl", "perl", "pl pm"],
  ["R#2f6cb5", "r", "r rmd"],
  ["SC#c23a32", "scala", "scala sbt"],
  ["EX#7a4fb5", "elixir", "ex exs"],
  ["ERL#a8325c", "erlang", "erl hrl"],
  ["HS#6a5a9c", "haskell", "hs"],
  ["CLJ#3f8a35", "clojure", "clj cljs edn"],
  ["GD#3f7fb0", "godot", "gd"],
  ["GD#3f7fb0", "godot-assets", "godot tscn tres import"],
  ["ASM#5f6675", "assembly", "asm s"],
  ["WA#5a4fcf", "webassembly", "wasm wat"],
  ["graphql", "graphql", "graphql gql"],
  ["idl", "proto", "proto idl"],
  ["sql", "database", "sql"],
  ["terraform", "terraform", "tf tfvars hcl"],
  ["http", "http", "http rest"],
  // Data and settings
  ["json", "json", "json jsonc json5 jsonl ndjson webmanifest", "composer.json composer.lock"],
  ["json", "nodejs", "", "package.json package-lock.json .nvmrc .node-version"],
  ["json", "tsconfig", "", "tsconfig.json tsconfig.node.json tsconfig.app.json tsconfig.base.json jsconfig.json"],
  ["jsonSchema", "json", "schema.json"],
  ["yaml", "yaml", "yaml yml"],
  ["yaml", "yarn", "", "yarn.lock .yarnrc .yarnrc.yml"],
  ["yaml", "pnpm", "", "pnpm-lock.yaml pnpm-workspace.yaml"],
  ["toml", "toml", "toml"],
  ["xml", "xml", "xml xsl xslt plist resx"],
  ["xsd", "xml", "xsd"],
  ["csv", "table", "csv tsv xls xlsx ods"],
  ["properties", "settings", "properties"],
  ["config", "settings", "ini conf cfg config rc"],
  ["config", "tune", "env", ".env"],
  ["config", "npm", "", ".npmrc .npmignore"],
  ["config", "nginx", "", "nginx.conf"],
  ["config", "xml", "", ".htaccess"],
  ["config", "robots", "", "robots.txt"],
  ["config", "eslint", "", ".eslintrc .eslintignore"],
  ["javaScript", "eslint", "", "eslint.config.js eslint.config.mjs eslint.config.ts"],
  ["config", "prettier", "", ".prettierrc .prettierignore"],
  ["json", "biome", "", "biome.json biome.jsonc"],
  ["typeScript", "vite", "", "vite.config.ts electron.vite.config.ts"],
  ["javaScript", "vite", "", "vite.config.js vite.config.mjs"],
  ["typeScript", "vitest", "", "vitest.config.ts"],
  ["javaScript", "webpack", "", "webpack.config.js"],
  ["css", "tailwindcss", "", "tailwind.config.js tailwind.config.ts"],
  ["editorConfig", "editorconfig", "", ".editorconfig"],
  ["gitignore", "git", "", ".gitignore .gitattributes .gitmodules .gitkeep .dockerignore .mailmap"],
  ["docker", "docker", "dockerfile", "dockerfile docker-compose.yml docker-compose.yaml compose.yml compose.yaml"],
  ["config", "jenkins", "", "jenkinsfile"],
  ["shell", "makefile", "mk", "makefile gnumakefile"],
  ["config", "cmake", "cmake", "cmakelists.txt"],
  // Programs and scripts
  ["shell", "console", "sh bash zsh fish cmd bat"],
  ["shell", "powershell", "ps1 psm1 psd1"],
  ["microsoftWindows", "exe", "exe msi"],
  ["binaryData", "dll", "dll so dylib node pdb"],
  ["binaryData", "hex", "bin dat o obj"],
  ["binaryData", "database", "db sqlite sqlite3 mdb"],
  // Texts
  ["markdown", "markdown", "md markdown mdx"],
  ["markdown", "readme", "", "readme.md readme"],
  ["markdown", "changelog", "", "changelog.md changelog"],
  ["text", "document", "txt text rst"],
  ["text", "log", "log"],
  ["text", "license", "", "license license.txt license.md licence copying notice notice.txt"],
  ["text", "lock", "lock"],
  ["text", "tex", "tex bib"],
  ["PDF#c23a32", "pdf", "pdf"],
  ["DOC#2f6cb5", "word", "doc docx odt rtf"],
  ["PPT#c8552b", "powerpoint", "ppt pptx odp"],
  ["patch", "diff", "patch diff"],
  // Everything else
  ["image", "image", "png jpg jpeg gif webp avif bmp ico icns tif tiff psd"],
  ["image", "svg", "svg"],
  ["AV#7a4fb5", "video", "mp4 mkv webm mov avi"],
  ["AV#7a4fb5", "audio", "mp3 wav ogg flac m4a"],
  ["font", "font", "woff woff2 ttf otf eot"],
  ["archive", "zip", "zip tar gz tgz bz2 xz 7z rar zst"],
  ["sourceMap", "json", "map"],
  ["text", "key", "key pem pub"],
  ["text", "certificate", "crt cer pfx p12"],
];

/** JetBrains has only a few kinds of folders, Material many. */
const FOLDERS: [jetbrains: string, material: string, names: string][] = [
  ["sourceRoot", "folder-src", "src source sources"],
  ["testRoot", "folder-test", "test tests __tests__ spec e2e"],
  ["excludeRoot", "folder-dist", "dist out build bin release target"],
  ["folder", "folder-docs", "docs doc documentation"],
  ["excludeRoot", "folder-node", "node_modules"],
  ["folder", "folder-git", ".git"],
  ["folder", "folder-github", ".github"],
  ["folder", "folder-vscode", ".vscode"],
  ["folder", "folder-intellij", ".idea"],
  ["folder", "folder-claude", ".claude"],
  ["folder", "folder-docker", "docker"],
  ["resourcesRoot", "folder-public", "public www wwwroot static"],
  ["resourcesRoot", "folder-resource", "resources res assets"],
  ["resourcesRoot", "folder-images", "images img icons pictures"],
  ["folder", "folder-font", "fonts font"],
  ["folder", "folder-css", "styles css scss style"],
  ["folder", "folder-javascript", "js javascript"],
  ["folder", "folder-typescript", "types typings ts"],
  ["folder", "folder-scripts", "scripts script"],
  ["folder", "folder-components", "components"],
  ["folder", "folder-hook", "hooks"],
  ["folder", "folder-config", "config configs settings conf"],
  ["folder", "folder-utils", "utils util helpers"],
  ["sourceRoot", "folder-lib", "lib libs"],
  ["excludeRoot", "folder-lib", "vendor"],
  ["sourceRoot", "folder-app", "app apps"],
  ["folder", "folder-api", "api"],
  ["folder", "folder-server", "server backend"],
  ["folder", "folder-client", "client frontend"],
  ["folder", "folder-shared", "shared common"],
  ["folder", "folder-database", "database db data"],
  ["folder", "folder-migrations", "migrations"],
  ["folder", "folder-class", "models entities classes"],
  ["folder", "folder-views", "views pages"],
  ["folder", "folder-controller", "controllers"],
  ["folder", "folder-routes", "routes router"],
  ["folder", "folder-template", "templates"],
  ["folder", "folder-i18n", "locales locale lang i18n texts translations"],
  ["sourceRoot", "folder-packages", "packages modules crates"],
  ["folder", "folder-examples", "examples example samples demo"],
  ["excludeRoot", "folder-temp", "temp tmp cache .cache"],
  ["folder", "folder-log", "logs log"],
];

export const UNKNOWN: FileType = { jetbrains: "unknown", material: "file" };
export const FOLDER: FileType = { jetbrains: "folder", material: "folder" };

const words = (text = "") => text.split(" ").filter(Boolean);
const extensions = new Map<string, FileType>();
const names = new Map<string, FileType>();
for (const [jetbrains, material, endings, whole] of TYPES) {
  for (const ending of words(endings)) extensions.set(ending, { jetbrains, material });
  for (const name of words(whole)) names.set(name, { jetbrains, material });
}
const folders = new Map(
  FOLDERS.flatMap(([jetbrains, material, known]) =>
    words(known).map((name) => [name, { jetbrains, material }] as const),
  ),
);

export const ALL_TYPES: FileType[] = [UNKNOWN, FOLDER, ...extensions.values(), ...names.values(), ...folders.values()];

/** The whole name says most, then the longest extension, then the name before one: `Dockerfile.dev`, `.env.local`. */
export function typeOfFile(name: string): FileType {
  const parts = name.toLowerCase().split(".");
  const cuts = parts.map((_, index) => index).slice(1);
  const known = names.get(parts.join("."));
  if (known) return known;
  for (const cut of cuts) {
    const type = extensions.get(parts.slice(cut).join("."));
    if (type) return type;
  }
  for (const cut of cuts.reverse()) {
    const type = names.get(parts.slice(0, cut).join("."));
    if (type) return type;
  }
  return UNKNOWN;
}

/** The whole name says most, then what it ends with: `far2l-source`, `unit_tests`. */
export function typeOfFolder(name: string): FileType {
  const plain = name.toLowerCase();
  const [, last = ""] = /[-_.](source|src|tests?)$/.exec(plain) ?? [];
  return folders.get(plain) ?? folders.get(last) ?? FOLDER;
}
