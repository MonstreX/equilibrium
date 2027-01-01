import { randomUUID } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { extname, join } from "node:path";
import { FIRST_AGENT, usualAgent } from "@shared/agents";
import { distroOf, inOneCase, isHost, isWindows } from "@shared/env";
import type { ProjectLooks } from "@shared/machines";
import { folderIn, type NewProject } from "@shared/new-project";
import { t } from "@shared/texts";
import type { EnvId, Project } from "@shared/types";
import { realPath } from "../env/folders";
import { locate } from "../env/locate";
import { newFolder } from "../env/new-folder";
import { baseName, hostPath, joinEnv, normalizePath } from "../env/paths";
import { homeOf, listDistros } from "../env/run";
import { gitInit } from "../git/git";
import type { Store } from "../store";
import { joinGroup } from "./groups";

const COLORS = ["#5b8def", "#d9776b", "#5fae7b", "#c79a4b", "#a07bd6", "#4fa9b5", "#cf6f9f", "#7f8a9b"];

const ICONS = [
  "favicon.svg",
  "favicon.png",
  "favicon.ico",
  "icon.svg",
  "icon.png",
  "logo.svg",
  "logo.png",
  ".idea/icon.svg",
  "public/favicon.svg",
  "public/favicon.png",
  "public/favicon.ico",
  "public/icon.svg",
  "public/icon.png",
  "public/logo.svg",
  "public/logo.png",
  "static/favicon.svg",
  "static/favicon.png",
  "static/favicon.ico",
  "src/app/favicon.ico",
  "app/favicon.ico",
];
const MAX_ICON = 256 * 1024;

const IMAGE_TYPES: Record<string, string> = {
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

/** Data URL of the first usual icon file in the folder. */
export async function findIcon(folder: string): Promise<string | undefined> {
  for (const name of ICONS) {
    const file = join(folder, name);
    const info = await stat(file).catch(() => null);
    if (!info?.isFile() || info.size === 0 || info.size > MAX_ICON) continue;
    const content = await readFile(file).catch(() => null);
    if (content) return `data:${IMAGE_TYPES[extname(name)]};base64,${content.toString("base64")}`;
  }
  return undefined;
}

interface Folder {
  path: string;
  env: EnvId;
}

export async function addProject(
  store: Store,
  { groupId, ...folder }: Folder & { groupId?: string },
): Promise<Project> {
  const project = await projectOf(store, folder);
  if (groupId) joinGroup(store, project, groupId);
  return project;
}

/** Makes the folder of a new project and adds it. Nothing happens and `null` comes back if the folder is there already. */
export async function createProject(
  store: Store,
  { place, name, git, groupId, ...input }: NewProject,
  tell: (message: string) => void,
): Promise<Project | null> {
  const { env, path } = isWindows(input.env) ? await locateInWindows(place) : { env: input.env, path: place };
  if ((await newFolder(env, path, name)) === "there") return null;
  const folder = folderIn(env, path, name);
  // The project is there without it, too, so this is told and does not take the project away.
  if (git) await gitInit(env, folder).catch((error: Error) => tell(t().git.notMade(folder, error.message)));
  const project = await addProject(store, { env, path: folder, groupId });
  store.update((state) => {
    state.newPlaces[env] = normalizePath(env, path);
  });
  return project;
}

/** The project of the folder, a new one if there is none yet. */
async function projectOf(store: Store, input: Folder): Promise<Project> {
  const { env, path: given } = isWindows(input.env) ? await locateInWindows(input.path) : input;
  const named = normalizePath(env, given);
  const known = findProject(store, env, named);
  if (known) return known;
  const path = await reachable(env, named);
  const icon = await findIcon(hostPath(env, path));
  // The same folder may have been added while this call was waiting for the disk or for WSL.
  const added = findProject(store, env, path);
  if (added) return added;
  const project: Project = {
    id: randomUUID(),
    name: baseName(path),
    path,
    env,
    color: COLORS[store.state.projects.length % COLORS.length],
    ...(icon ? { icon } : {}),
    provider: usualAgent({ provider: FIRST_AGENT }, store.state.settings),
    accounts: {},
    commands: [],
    allowedSites: [],
  };
  store.update((state) => {
    state.projects.push(project);
    state.activeProjectId = project.id;
  });
  return project;
}

/** The path of the folder that the app itself can read: Windows does not follow the links of Linux. */
async function reachable(env: EnvId, path: string): Promise<string> {
  const isFolder = async (one: string) => (await stat(hostPath(env, one)).catch(() => null))?.isDirectory() ?? false;
  if (await isFolder(path)) return path;
  const real = isHost(env) ? null : await realPath(env, path);
  if (real !== null && (await isFolder(real))) return real;
  throw new Error(t().common.folderNotFound(path));
}

/** Finds the project of a folder and shows it. One that is put aside has to come back first, see `inactive.ts`. */
function findProject(store: Store, env: EnvId, path: string): Project | undefined {
  const found = store.state.projects.find((project) => project.env === env && samePath(env, project.path, path));
  if (found && !found.inactive) activate(store, found.id);
  return found;
}

/** Windows writes the name of a distro in any letter case; `wsl.exe` lists the real one. */
async function locateInWindows(picked: string): Promise<{ env: EnvId; path: string }> {
  const place = locate(picked);
  const distro = distroOf(place.env);
  if (!distro) return place;
  const name = (await listDistros()).find((known) => known.toLowerCase() === distro.toLowerCase());
  return name ? { env: `wsl:${name}`, path: place.path } : place;
}

function samePath(env: EnvId, a: string, b: string): boolean {
  const [left, right] = [a, b].map((path) => path.replace(/(?<=.)[\\/]+$/, ""));
  return inOneCase(env, left) === inOneCase(env, right);
}

export function activate(store: Store, projectId: string): void {
  if (!store.state.projects.some(({ id }) => id === projectId)) throw new Error(t().common.projectNotFound);
  store.update((state) => {
    state.activeProjectId = projectId;
  });
}

/** An empty string instead of an icon removes it. */
export function changeLooks(project: Project, looks: ProjectLooks): void {
  Object.assign(project, looks);
  if (!project.icon) delete project.icon;
}

export function updateProject(store: Store, id: string, patch: ProjectLooks): void {
  const project = store.project(id);
  store.update(() => changeLooks(project, patch));
}

/** Folders inside `path` of an environment, for choosing a project's folder. An empty path means the home folder. */
export async function listEnvDirs(env: EnvId, path: string): Promise<{ path: string; dirs: string[] }> {
  const folder = path ? normalizePath(env, path) : await homeOf(env);
  const entries = await readdir(hostPath(env, folder), { withFileTypes: true }).catch(() => {
    throw new Error(t().disk.folderNotOpened(folder));
  });
  const dirs = await Promise.all(
    entries.map(async (entry) => {
      if (!entry.isSymbolicLink()) return entry.isDirectory();
      const target = await stat(hostPath(env, joinEnv(env, folder, entry.name))).catch(() => null);
      return target?.isDirectory() ?? false;
    }),
  );
  const names = entries.filter((_, index) => dirs[index]).map((entry) => entry.name);
  return { path: folder, dirs: names.sort((a, b) => a.localeCompare(b)) };
}
